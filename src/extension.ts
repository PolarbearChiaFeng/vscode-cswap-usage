import * as vscode from 'vscode';
import {
	CswapAccount,
	CswapError,
	CswapList,
	UsageWindow,
	accountLabel,
	fetchAccounts,
	peakPct,
	resolveExecutable,
	runAutoOnce,
	switchAccount
} from './cswap';
import {
	ACCOUNT_SEPARATOR,
	ACTIVE_MARKER,
	eighthBar,
	padEndWide,
	padStartWide
} from './glyphs';

/**
 * 輪詢間隔下限 60 秒。
 *
 * 這個下限保護的不是 API，而是本機成本。API 的保護在 cswap 自己身上：
 * 依 cswap 的 poll_policy.py，`SERVE_TTL_S = 180` 是所有 collector 共用的新鮮度地板，
 * 比它新的資料一律從 store 直接供應、不發請求，所以
 * 「一個 token 的最大持續請求率是 1/SERVE_TTL_S，與開了幾個介面無關」。
 * 因此我們多久呼叫一次 CLI 不影響 API 請求量，只影響能多快看到 store 裡的最新值——
 * 包含 cswap 在 urgent mode（URGENT_INTERVAL_S = 60）取得的加速更新。
 */
const MIN_INTERVAL_SECONDS = 60;
const CONFIG_SECTION = 'cswapUsage';
/** 超過這個秒數就在更新時間前加警示，代表這組數字已經不新。 */
const STALE_NOTICE_SECONDS = 600;

type Format = 'number' | 'full';

/**
 * 正向（已用，從 0% 往上）或反向（剩餘，從 100% 往下）。
 *
 * 這一個設定同時決定數字與長條的方向。刻意不拆成兩個設定：
 * 數字說「已用 47%」而長條畫「剩 53%」會是主動誤導。
 *
 * 門檻（warnThreshold／errorThreshold）一律維持「已用」語意，不隨模式翻轉——
 * 否則 75／90 得改成 25／10，既有設定會斷，看設定還要先想現在是哪個模式。
 * 因此這個模式純粹是呈現層。
 */
type DisplayMode = 'used' | 'remaining';

interface Settings {
	executable: string;
	intervalSeconds: number;
	format: Format;
	displayMode: DisplayMode;
	/**
	 * 是否讓 cswap 在帳號快用完時自動換帳號。**預設關閉。**
	 * 自動切換會在使用者不知情時改變「目前是哪個帳號」，而 work／home 對應不同工作內容；
	 * 使用者必須先知道它開著，才不會被自己的工具搞混。
	 */
	autoSwitch: boolean;
	warnThreshold: number;
	errorThreshold: number;
	priority: number;
}

function readSettings(): Settings {
	const cfg = vscode.workspace.getConfiguration(CONFIG_SECTION);
	return {
		executable: resolveExecutable(cfg.get<string>('executablePath', '~/.local/bin/cswap')),
		intervalSeconds: Math.max(MIN_INTERVAL_SECONDS, cfg.get<number>('refreshIntervalSeconds', 60)),
		format: cfg.get<Format>('format', 'number'),
		displayMode: cfg.get<DisplayMode>('displayMode', 'used'),
		autoSwitch: cfg.get<boolean>('autoSwitch', false),
		warnThreshold: cfg.get<number>('warnThreshold', 75),
		errorThreshold: cfg.get<number>('errorThreshold', 90),
		priority: cfg.get<number>('statusBarPriority', 100)
	};
}

/** 把「已用」百分比換成目前模式要顯示的數值。 */
function displayPct(usedPct: number | undefined, mode: DisplayMode): number | undefined {
	if (typeof usedPct !== 'number') {
		return undefined;
	}
	const clamped = Math.min(100, Math.max(0, usedPct));
	return mode === 'used' ? clamped : 100 - clamped;
}

/**
 * 模式標籤。掛在整條狀態列的最前面一次，而不是每個帳號的數字前面各掛一個「剩」。
 * 消歧義只需要一處：帳號越多，前置標籤越省，而且不會讓每個數字都變長。
 */
const MODE_LABEL: Record<DisplayMode, string> = {
	used: 'Usage',
	remaining: 'Remain'
};

const MODE_HINT: Record<DisplayMode, string> = {
	used: 'percentage consumed',
	remaining: 'percentage left'
};

/** 數字一律只有百分比；「這是已用還是剩餘」由前置的模式標籤回答。 */
function pctText(usedPct: number | undefined, mode: DisplayMode): string {
	const value = displayPct(usedPct, mode);
	return value === undefined ? '–' : `${Math.round(value)}%`;
}

function formatAge(seconds: number): string {
	if (seconds < 60) {
		return `${Math.round(seconds)} sec ago`;
	}
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) {
		return `${minutes} min ago`;
	}
	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;
	return rest ? `${hours} hr ${rest} min ago` : `${hours} hr ago`;
}

/**
 * 這一組數字最後一次成功從上游取得的時間。
 *
 * 用的是 cswap 回傳的 `usageFetchedAt`（每個帳號各自一份），不是本 extension
 * 讀取 CLI 的時間——後者只代表「我什麼時候去問」，前者才是資料本身的新鮮度。
 * 兩者可以差很多：CLI 在 SERVE_TTL_S 內是從 store 供應的。
 */
function formatUpdatedAt(account: CswapAccount): string | undefined {
	if (!account.usageFetchedAt) {
		return undefined;
	}
	const at = new Date(account.usageFetchedAt);
	if (Number.isNaN(at.getTime())) {
		return undefined;
	}

	const now = Date.now();
	const ageSeconds =
		typeof account.usageAgeSeconds === 'number'
			? account.usageAgeSeconds
			: Math.max(0, (now - at.getTime()) / 1000);

	// 跨日時補上日期，否則只有時間會誤讀成今天。
	const sameDay = new Date(now).toDateString() === at.toDateString();
	const clock = sameDay
		? at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
		: at.toLocaleString(undefined, {
				month: 'numeric',
				day: 'numeric',
				hour: '2-digit',
				minute: '2-digit',
				hour12: false
			});

	const stale = ageSeconds >= STALE_NOTICE_SECONDS ? '⚠ ' : '';
	return `${stale}Last updated ${clock} (${formatAge(ageSeconds)})`;
}

function statusText(account: CswapAccount, settings: Settings): string {
	const marker = account.active ? ACTIVE_MARKER : '';
	const name = accountLabel(account);

	if (account.usageStatus && account.usageStatus !== 'ok') {
		return `${marker}${name} ⚠`;
	}

	if (settings.format === 'full') {
		const five = pctText(account.usage?.fiveHour?.pct, settings.displayMode);
		const seven = pctText(account.usage?.sevenDay?.pct, settings.displayMode);
		return `${marker}${name} 5h ${five} 7d ${seven}`;
	}

	// 只顯示綁定窗口——已用最高、等價於剩餘最少的那一個。
	// 那是會先卡住你的窗口，也是決定要不要切帳號的依據；兩種模式指向同一個窗口。
	return `${marker}${name} ${pctText(peakPct(account), settings.displayMode)}`;
}

/** tooltip 的用量列。放在 code block 裡，等寬且由這裡精確控制欄位，不依賴 Markdown 表格。 */
function usageLines(account: CswapAccount, mode: DisplayMode): string[] {
	const windows: Array<[string, UsageWindow | undefined]> = [
		['5 hours', account.usage?.fiveHour],
		['7 days', account.usage?.sevenDay]
	];

	const labelWidth = 7; // 「5 hours」的顯示寬度，「7 days」補到同寬
	const pctWidth = 4; // 兩種模式的欄寬一致，切換時畫面不會跳動
	return windows
		.filter(([, w]) => w !== undefined)
		.map(([name, w]) => {
			// 長條與數字同向：兩者都經過 displayPct，不會一個正一個反。
			const bar = eighthBar(displayPct(w?.pct, mode));
			const label = padEndWide(name, labelWidth);
			const pct = padStartWide(pctText(w?.pct, mode), pctWidth);
			const reset = w?.countdown ? `  resets in ${w.countdown}` : '';
			return `${bar}  ${label}  ${pct}${reset}`;
		});
}

/**
 * 面板列表用的一行摘要。**不放長條**：QuickPick 的 detail 只有一行，
 * 兩個窗口的 10 格長條加上百分比與重設時間會超長被截斷，長條反而先被犧牲。
 * 改成純文字，重設時間用括號跟在自己的窗口後面，不必再標哪個是哪個。
 */
function panelDetail(account: CswapAccount, mode: DisplayMode): string {
	const windows: Array<[string, UsageWindow | undefined]> = [
		['5h', account.usage?.fiveHour],
		['7d', account.usage?.sevenDay]
	];
	const parts = windows
		.filter(([, w]) => w !== undefined)
		.map(([name, w]) => {
			const pct = pctText(w?.pct, mode);
			return w?.countdown ? `${name} ${pct} (${w.countdown})` : `${name} ${pct}`;
		});

	if (typeof account.usageAgeSeconds === 'number') {
		const stale = account.usageAgeSeconds >= STALE_NOTICE_SECONDS ? '⚠ ' : '';
		parts.push(`${stale}updated ${formatAge(account.usageAgeSeconds)}`);
	}
	return parts.join('   ·   ');
}

function appendAccountSection(md: vscode.MarkdownString, account: CswapAccount, mode: DisplayMode): void {
	md.appendMarkdown(`**${accountLabel(account)}**${account.active ? ' — active' : ''}`);
	// email 用 code span 包起來：Markdown 會把裸 email 自動變成藍色連結，比帳號名還醒目。
	if (account.email) {
		md.appendMarkdown(`  \`${account.email}\``);
	}
	md.appendMarkdown('\n\n');

	if (account.usageStatus && account.usageStatus !== 'ok') {
		md.appendMarkdown(`⚠ status: \`${account.usageStatus}\`\n\n`);
	}

	const lines = usageLines(account, mode);
	if (lines.length) {
		md.appendCodeblock(lines.join('\n'), 'text');
	}

	const notes: string[] = [];
	const seven = account.usage?.sevenDay;
	// 「在配速內」是預設狀態，不需要每次告知；只在異常時才出聲。
	if (seven?.aheadOfPace && typeof seven.expectedPct === 'number') {
		notes.push(
			`⚠ 7-day window is ahead of pace: now ${pctText(seven.pct, mode)}, expected ${pctText(seven.expectedPct, mode)}`
		);
	}
	if (seven?.willLastToReset === false) {
		notes.push('⚠ At the current rate the 7-day window will not last until reset');
	}
	const updatedAt = formatUpdatedAt(account);
	if (updatedAt) {
		notes.push(updatedAt);
	}
	if (notes.length) {
		md.appendMarkdown(notes.join('\n\n') + '\n\n');
	}

	// 非啟用帳號給一個切換按鈕。命令參數要 JSON 編碼進 query，且 md.isTrusted 必須為 true。
	if (!account.active) {
		const args = encodeURIComponent(JSON.stringify([account.number]));
		md.appendMarkdown(
			`[$(arrow-swap) Switch to ${accountLabel(account)}](command:cswapUsage.switchTo?${args})\n\n`
		);
	}
}

interface TooltipSettings extends Settings {
	autoBlockedNow?: boolean;
}

function buildTooltip(accounts: CswapAccount[], settings: TooltipSettings): vscode.MarkdownString {
	const md = new vscode.MarkdownString(undefined, true);
	md.isTrusted = true;

	accounts.forEach((account, index) => {
		if (index > 0) {
			md.appendMarkdown('---\n\n');
		}
		appendAccountSection(md, account, settings.displayMode);
	});

	const current = settings.displayMode;
	const next: DisplayMode = current === 'used' ? 'remaining' : 'used';
	const autoState = settings.autoBlockedNow
		? '**BLOCKED** — no account has quota left'
		: settings.autoSwitch
			? '**ON** — accounts may change on their own'
			: '**OFF** — accounts only change when you ask';
	md.appendMarkdown(
		`Auto switch: ${autoState}\n\n` +
			`Showing **${MODE_LABEL[current]}** (${MODE_HINT[current]})\n\n` +
			`[$(list-selection) Open panel](command:cswapUsage.openPanel) — accounts, switching and ` +
			`**${MODE_LABEL[next]}** all in one place\n\n` +
			`Refreshes every ${settings.intervalSeconds}s · [Refresh now](command:cswapUsage.refresh)`
	);
	return md;
}

type PanelAction =
	| { type: 'switch'; slot: number }
	| { type: 'toggle' }
	| { type: 'auto' }
	| { type: 'refresh' }
	| { type: 'none' };

interface PanelItem extends vscode.QuickPickItem {
	action: PanelAction;
}

type Severity = 'error' | 'warn' | 'none';

function severityOf(accounts: CswapAccount[], settings: Settings, autoBlocked = false): Severity {
	// 自動切換被卡住＝兩個帳號都沒額度，比任何門檻都嚴重。
	if (autoBlocked) {
		return 'error';
	}
	if (accounts.some((a) => a.usageStatus && a.usageStatus !== 'ok')) {
		return 'warn';
	}
	const peaks = accounts.map((a) => peakPct(a)).filter((p): p is number => typeof p === 'number');
	if (!peaks.length) {
		return 'none';
	}
	const worst = Math.max(...peaks);
	if (worst >= settings.errorThreshold) {
		return 'error';
	}
	return worst >= settings.warnThreshold ? 'warn' : 'none';
}

/**
 * 只用 VSCode 官方提供的兩個 status bar 顏色。
 * 官方 UX 準則明確列「不要加自訂顏色」，所以這裡不使用 charts.* 之類的主題色。
 */
function applySeverity(item: vscode.StatusBarItem, severity: Severity): void {
	item.backgroundColor =
		severity === 'error'
			? new vscode.ThemeColor('statusBarItem.errorBackground')
			: severity === 'warn'
				? new vscode.ThemeColor('statusBarItem.warningBackground')
				: undefined;
}

class UsageStatusBar {
	/** 官方 UX 準則：不要加超過一個 status bar item。所以永遠只有這一個。 */
	private readonly item: vscode.StatusBarItem;
	private timer: NodeJS.Timeout | undefined;
	private settings = readSettings();
	private lastList: CswapList | undefined;
	private lastFetchMs = 0;
	private inFlight = false;
	/** 防止兩個切換同時進行；cswap 自己有檔案鎖，這一層只是避免介面上重複觸發。 */
	private switching = false;
	private panel: vscode.QuickPick<PanelItem> | undefined;
	/** 自動切換想切但找不到可用目標（兩個帳號都滿了）。這是最需要被看到的狀態。 */
	private autoBlocked = false;
	private lastAutoNote: string | undefined;
	private autoInFlight = false;

	constructor(private readonly output: vscode.OutputChannel) {
		this.item = vscode.window.createStatusBarItem(
			vscode.StatusBarAlignment.Right,
			this.settings.priority
		);
		// 點擊開面板：內容、切帳號、顯示模式都在裡面，且結果顯示在面板上而非右下角通知。
		this.item.command = 'cswapUsage.openPanel';
	}

	start(): void {
		void this.refresh();
		this.scheduleTimer();
	}

	private scheduleTimer(): void {
		if (this.timer) {
			clearInterval(this.timer);
		}
		this.timer = setInterval(() => void this.refresh(), this.settings.intervalSeconds * 1000);
	}

	reloadSettings(): void {
		this.settings = readSettings();
		this.scheduleTimer();
		// 只重繪，不重新呼叫 cswap——調設定不該連帶增加 API 呼叫。
		if (this.lastList) {
			this.render(this.lastList);
		}
	}

	/** 視窗重新取得焦點時補一次，但不早於一個輪詢間隔，避免打亂 cswap 自己的節流。 */
	refreshIfStale(): void {
		if (Date.now() - this.lastFetchMs >= this.settings.intervalSeconds * 1000) {
			void this.refresh();
		}
	}

	async refresh(): Promise<void> {
		if (this.inFlight) {
			return;
		}
		this.inFlight = true;
		try {
			const list = await fetchAccounts(this.settings.executable);
			this.lastFetchMs = Date.now();
			this.lastList = list;
			this.render(list);
		} catch (error) {
			this.renderError(error);
			return;
		} finally {
			this.inFlight = false;
		}

		await this.runAutoTick();
	}

	/**
	 * 每次輪詢跑一次自動切換評估。
	 *
	 * 用 `cswap auto --once` 而非常駐 loop：多個 VSCode 視窗各跑一份常駐引擎會互搶，
	 * 而 `--once` 的 cooldown 與 quarantine 是跨行程共用並有檔案鎖的。
	 * 手動切換進行中時跳過，避免兩件事同時動憑證。
	 */
	private async runAutoTick(): Promise<void> {
		if (!this.settings.autoSwitch || this.switching || this.autoInFlight) {
			return;
		}
		this.autoInFlight = true;
		try {
			const outcome = await runAutoOnce(this.settings.executable);
			this.output.appendLine(
				`[${new Date().toISOString()}] auto --once → exit ${outcome.exitCode}` +
					`${outcome.switchedTo ? `, switched to ${outcome.switchedTo}` : ''}` +
					`${outcome.reason ? `, ${outcome.reason}` : ''}`
			);

			this.autoBlocked = outcome.exitCode === 3;

			if (outcome.exitCode === 0) {
				this.lastAutoNote = `Auto-switched to ${outcome.switchedTo ?? 'another account'}`;
				// 切換後重讀，讓狀態列的 ▸ 標記與數字反映新帳號。
				const list = await fetchAccounts(this.settings.executable);
				this.lastFetchMs = Date.now();
				this.lastList = list;
				this.render(list);
				return;
			}
			if (outcome.exitCode === 3) {
				this.lastAutoNote = `Auto switch blocked: no account has quota left${outcome.reason ? ` — ${outcome.reason}` : ''}`;
			} else if (outcome.exitCode === 1) {
				this.lastAutoNote = `Auto switch error${outcome.reason ? `: ${outcome.reason}` : ''}`;
			} else {
				this.lastAutoNote = undefined;
			}
			// 沒切換也要重畫：auto blocked 會影響狀態列的字與顏色。
			if (this.lastList) {
				this.render(this.lastList);
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.output.appendLine(`[${new Date().toISOString()}] auto --once failed: ${message}`);
			this.lastAutoNote = `Auto switch could not run: ${message}`;
		} finally {
			this.autoInFlight = false;
		}
	}

	/** 開關自動切換，寫回使用者設定。 */
	async toggleAutoSwitch(): Promise<void> {
		const cfg = vscode.workspace.getConfiguration(CONFIG_SECTION);
		const next = !this.settings.autoSwitch;
		await cfg.update('autoSwitch', next, vscode.ConfigurationTarget.Global);
		if (!next) {
			// 關掉就清掉卡住狀態，否則紅底會留著。
			this.autoBlocked = false;
			this.lastAutoNote = undefined;
			if (this.lastList) {
				this.render(this.lastList);
			}
		} else {
			await this.runAutoTick();
		}
	}

	private render(list: CswapList): void {
		// 啟用中的排前面，其餘依 slot 編號，讓位置穩定不跳動。
		const accounts = [...list.accounts].sort(
			(a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)) || a.number - b.number
		);

		if (!accounts.length) {
			this.renderError(new CswapError('cswap reported no accounts'));
			return;
		}

		const label = MODE_LABEL[this.settings.displayMode];
		const body = accounts.map((a) => statusText(a, this.settings)).join(ACCOUNT_SEPARATOR);
		// 開與關都明講。只在開啟時顯示會讓「關」變成看不見的狀態，使用者要求兩種都看得出來。
		const auto = this.autoBlocked ? 'auto blocked' : this.settings.autoSwitch ? 'auto on' : 'auto off';
		this.item.text = `${label} ${body} · ${auto}`;
		this.item.tooltip = buildTooltip(accounts, {
			...this.settings,
			autoBlockedNow: this.autoBlocked
		});
		applySeverity(this.item, severityOf(accounts, this.settings, this.autoBlocked));
		this.item.show();
	}

	private renderError(error: unknown): void {
		const message = error instanceof Error ? error.message : String(error);
		const hint = error instanceof CswapError ? error.hint : undefined;
		this.output.appendLine(`[${new Date().toISOString()}] ${message}${hint ? ` — ${hint}` : ''}`);

		const md = new vscode.MarkdownString(undefined, true);
		md.isTrusted = true;
		md.appendMarkdown(`**Failed to read cswap**\n\n${message}\n\n`);
		if (hint) {
			md.appendMarkdown(`${hint}\n\n`);
		}
		md.appendMarkdown(
			`Executable: \`${this.settings.executable}\`\n\n[Retry now](command:cswapUsage.refresh)`
		);

		this.item.text = '$(warning) cswap';
		this.item.tooltip = md;
		applySeverity(this.item, 'error');
		this.item.show();
	}

	/** 切換正向／反向並寫回使用者設定，這樣狀態列點擊與設定介面永遠一致。 */
	async toggleDisplayMode(): Promise<void> {
		const cfg = vscode.workspace.getConfiguration(CONFIG_SECTION);
		const next: DisplayMode = this.settings.displayMode === 'used' ? 'remaining' : 'used';
		await cfg.update('displayMode', next, vscode.ConfigurationTarget.Global);
		// onDidChangeConfiguration 會觸發 reloadSettings 重繪，這裡不必自己畫。
	}

	/**
	 * 點狀態列開的面板。用 createQuickPick 而非 showQuickPick，才能自己控制 busy、
	 * title 與 items，讓切換結果顯示在面板上——右下角通知會互相覆蓋，使用者明確反映過。
	 */
	async openPanel(message?: string): Promise<void> {
		if (!this.lastList) {
			await this.refresh();
		}

		this.panel?.dispose();
		const qp = vscode.window.createQuickPick<PanelItem>();
		this.panel = qp;
		// 切換過程會短暫失焦，不設這個面板會自己關掉。
		qp.ignoreFocusOut = true;

		const paint = (note?: string) => {
			const mode = this.settings.displayMode;
			// 沒有當次結果時，帶出最近一次自動切換的結果——那是使用者沒在看螢幕時發生的事。
			const shown = note ?? this.lastAutoNote;
			qp.title = shown
				? shown
				: `cswap accounts — showing ${MODE_LABEL[mode]} (${MODE_HINT[mode]})`;
			qp.placeholder = 'Pick an account to switch to it, or change how usage is shown';

			const accounts = [...(this.lastList?.accounts ?? [])].sort(
				(a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)) || a.number - b.number
			);
			const items: PanelItem[] = accounts.map((a) => ({
				label: `${a.active ? ACTIVE_MARKER + ' ' : '   '}${accountLabel(a)}`,
				description: `${MODE_LABEL[mode]} ${pctText(peakPct(a), mode)}${a.active ? '   (active)' : ''}`,
				detail: panelDetail(a, mode),
				action: a.active ? { type: 'none' } : { type: 'switch', slot: a.number }
			}));

			const next: DisplayMode = mode === 'used' ? 'remaining' : 'used';
			const autoOn = this.settings.autoSwitch;
			items.push(
				{ label: '', kind: vscode.QuickPickItemKind.Separator, action: { type: 'none' } },
				{
					label: autoOn ? '$(sync-ignored) Turn auto switch OFF' : '$(sync) Turn auto switch ON',
					description: autoOn
						? 'currently ON — it may change accounts on its own'
						: 'currently OFF — accounts only change when you ask',
					detail: autoOn
						? 'While ON, cswap switches away from the active account once it nears its limit. It can also move you off an account you picked by hand.'
						: 'While OFF, nothing changes accounts unless you pick one here.',
					action: { type: 'auto' }
				},
				{
					label: `$(arrow-swap) Show ${MODE_LABEL[next]}`,
					description: MODE_HINT[next],
					action: { type: 'toggle' }
				},
				{
					label: '$(refresh) Refresh now',
					description: `re-read cswap (auto every ${this.settings.intervalSeconds}s)`,
					action: { type: 'refresh' }
				}
			);
			qp.items = items;
		};

		paint(message);

		qp.onDidAccept(async () => {
			const picked = qp.selectedItems[0];
			if (!picked) {
				return;
			}
			switch (picked.action.type) {
				case 'switch': {
					qp.busy = true;
					const note = await this.performSwitch(picked.action.slot);
					qp.busy = false;
					paint(note);
					return;
				}
				case 'auto': {
					qp.busy = true;
					await this.toggleAutoSwitch();
					qp.busy = false;
					paint(
						this.settings.autoSwitch
							? 'Auto switch is now ON — it may change accounts on its own'
							: 'Auto switch is now OFF — accounts only change when you ask'
					);
					return;
				}
				case 'toggle': {
					await this.toggleDisplayMode();
					paint();
					return;
				}
				case 'refresh': {
					qp.busy = true;
					await this.refresh();
					qp.busy = false;
					paint('Re-read cswap');
					return;
				}
				default:
					return;
			}
		});
		qp.onDidHide(() => {
			qp.dispose();
			if (this.panel === qp) {
				this.panel = undefined;
			}
		});
		qp.show();
	}

	/** 執行切換並回傳一句要顯示在面板標題的結果。不發右下角通知。 */
	private async performSwitch(slot: number): Promise<string> {
		if (this.switching) {
			return 'A switch is already in progress';
		}
		this.switching = true;
		try {
			const outcome = await switchAccount(this.settings.executable, slot);
			await this.refresh();

			const target = outcome.to ?? `slot ${slot}`;
			this.output.appendLine(
				`[${new Date().toISOString()}] switch slot ${slot} → exit ${outcome.exitCode}` +
					`${outcome.from ? `, from ${outcome.from}` : ''}${outcome.to ? `, to ${outcome.to}` : ''}` +
					`${outcome.reason ? `, reason: ${outcome.reason}` : ''}`
			);

			switch (outcome.exitCode) {
				case 0:
					return `Switched to ${target} — macOS applies within ~30s (reopen the Claude Code tab to apply now)`;
				case 2:
					return `Already on ${target} — nothing changed`;
				case 3:
					return `Could not switch: no viable target${outcome.reason ? ` — ${outcome.reason}` : ''}`;
				default:
					return `Switch failed (exit ${outcome.exitCode})${outcome.reason ? `: ${outcome.reason}` : ''} — see the cswap Usage output`;
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.output.appendLine(`[${new Date().toISOString()}] switch slot ${slot} failed: ${message}`);
			return `Switch failed: ${message}`;
		} finally {
			this.switching = false;
		}
	}

	/** tooltip 的切換按鈕。切完直接開面板顯示結果，避免右下角通知互相覆蓋。 */
	async switchTo(slot: number): Promise<void> {
		const note = await this.performSwitch(slot);
		await this.openPanel(note);
	}

	async showDetails(): Promise<void> {
		if (!this.lastList) {
			await this.refresh();
		}
		const list = this.lastList;
		if (!list) {
			void vscode.window.showWarningMessage(
				'No cswap usage data available yet. See the "cswap Usage" output channel.'
			);
			return;
		}

		const picks = list.accounts.map((account) => ({
			label: `${account.active ? ACTIVE_MARKER : '　'}${accountLabel(account)}`,
			description: account.email ?? '',
			detail: usageLines(account, this.settings.displayMode).join('　　')
		}));

		await vscode.window.showQuickPick(picks, {
			title: 'cswap account usage (read-only — does not switch accounts)',
			placeHolder: 'Press Esc to close'
		});
	}

	dispose(): void {
		if (this.timer) {
			clearInterval(this.timer);
		}
		this.item.dispose();
	}
}

export function activate(context: vscode.ExtensionContext): void {
	const output = vscode.window.createOutputChannel('cswap Usage');
	const statusBar = new UsageStatusBar(output);

	context.subscriptions.push(
		output,
		statusBar,
		vscode.commands.registerCommand('cswapUsage.refresh', () => statusBar.refresh()),
		vscode.commands.registerCommand('cswapUsage.showDetails', () => statusBar.showDetails()),
		vscode.commands.registerCommand('cswapUsage.toggleDisplayMode', () => statusBar.toggleDisplayMode()),
		vscode.commands.registerCommand('cswapUsage.switchTo', (slot: number) => statusBar.switchTo(slot)),
		vscode.commands.registerCommand('cswapUsage.openPanel', () => statusBar.openPanel()),
		vscode.commands.registerCommand('cswapUsage.toggleAutoSwitch', () => statusBar.toggleAutoSwitch()),
		vscode.workspace.onDidChangeConfiguration((event) => {
			if (event.affectsConfiguration(CONFIG_SECTION)) {
				statusBar.reloadSettings();
			}
		}),
		vscode.window.onDidChangeWindowState((state) => {
			if (state.focused) {
				statusBar.refreshIfStale();
			}
		})
	);

	statusBar.start();
}

export function deactivate(): void {
	// 狀態列項目與計時器都掛在 context.subscriptions，由 VSCode 回收。
}
