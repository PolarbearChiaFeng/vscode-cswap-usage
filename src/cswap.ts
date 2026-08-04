import { execFile } from 'child_process';
import * as os from 'os';
import * as path from 'path';

/** cswap --list --json 的 payload。契約是 additive，未知欄位一律忽略。 */
export const SUPPORTED_SCHEMA_VERSION = 1;

export interface UsageWindow {
	pct?: number;
	resetsAt?: string;
	countdown?: string;
	clock?: string;
	/** 只有 sevenDay 會有以下欄位 */
	expectedPct?: number;
	aheadOfPace?: boolean;
	projectedExhaustionAt?: string;
	willLastToReset?: boolean;
}

export interface CswapAccount {
	number: number;
	email?: string;
	alias?: string;
	organizationName?: string;
	active?: boolean;
	usageStatus?: string;
	usage?: {
		fiveHour?: UsageWindow;
		sevenDay?: UsageWindow;
	};
	usageFetchedAt?: string;
	usageAgeSeconds?: number;
}

export interface CswapList {
	schemaVersion: number;
	activeAccountNumber?: number;
	accounts: CswapAccount[];
}

export class CswapError extends Error {
	constructor(message: string, readonly hint?: string) {
		super(message);
		this.name = 'CswapError';
	}
}

export function resolveExecutable(configured: string): string {
	const raw = configured.trim() || '~/.local/bin/cswap';
	if (raw === '~') {
		return os.homedir();
	}
	if (raw.startsWith('~/')) {
		return path.join(os.homedir(), raw.slice(2));
	}
	return raw;
}

interface RunResult {
	stdout: string;
	stderr: string;
	/** 行程結束碼。cswap 的 switch／auto 用結束碼表達結果，所以不能吞掉。 */
	exitCode: number;
}

/**
 * 執行 cswap。**非零結束碼不算失敗**——cswap 用結束碼表達結果
 * （switch：0 已切換／1 錯誤／2 無需動作／3 無可用目標），所以照原樣回傳給呼叫端判斷。
 * 只有真正無法執行（找不到執行檔、逾時）才 reject。
 */
function runCswap(executable: string, args: string[], timeoutMs: number): Promise<RunResult> {
	// VSCode 繼承的 PATH 不一定含使用者層級的 bin 目錄，補上避免 cswap 自己再 spawn 時失敗。
	const extraPath = [
		path.join(os.homedir(), '.local', 'bin'),
		'/opt/homebrew/bin',
		'/usr/local/bin'
	].join(path.delimiter);

	return new Promise((resolve, reject) => {
		execFile(
			executable,
			args,
			{
				timeout: timeoutMs,
				maxBuffer: 4 * 1024 * 1024,
				env: { ...process.env, PATH: `${process.env.PATH ?? ''}${path.delimiter}${extraPath}` }
			},
			(error, stdout, stderr) => {
				if (error) {
					const code = (error as NodeJS.ErrnoException).code;
					if (code === 'ENOENT') {
						reject(
							new CswapError(
								`cswap not found: ${executable}`,
								'Check the cswapUsage.executablePath setting, or run `which cswap` to find the real path.'
							)
						);
						return;
					}
					if (code === 'ETIMEDOUT' || (error as { killed?: boolean }).killed) {
						reject(
							new CswapError('cswap timed out', 'It may be waiting on the API; the next poll will retry.')
						);
						return;
					}
					// 非零結束碼：execFile 把它放在 error.code（數字）。這是結果，不是失敗。
					if (typeof code === 'number') {
						resolve({ stdout, stderr, exitCode: code });
						return;
					}
					reject(new CswapError(error.message, stderr.trim() || undefined));
					return;
				}
				resolve({ stdout, stderr, exitCode: 0 });
			}
		);
	});
}

export async function fetchAccounts(executable: string, timeoutMs = 25_000): Promise<CswapList> {
	const { stdout, stderr } = await runCswap(executable, ['--list', '--json'], timeoutMs);

	if (!stdout.trim()) {
		throw new CswapError('cswap produced no output', stderr.trim() || undefined);
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(stdout);
	} catch {
		throw new CswapError('cswap output is not valid JSON');
	}

	if (typeof parsed !== 'object' || parsed === null) {
		throw new CswapError('cswap output is not the expected object');
	}

	const payload = parsed as Record<string, unknown>;

	if (payload.error) {
		const err = payload.error as Record<string, unknown>;
		const message = typeof err.message === 'string' ? err.message : JSON.stringify(err);
		throw new CswapError(`cswap reported an error: ${message}`);
	}

	if (payload.schemaVersion !== SUPPORTED_SCHEMA_VERSION) {
		throw new CswapError(
			`Unsupported cswap schemaVersion: ${String(payload.schemaVersion)}`,
			`This extension has only been verified against schemaVersion ${SUPPORTED_SCHEMA_VERSION}. Upstream changed \u2014 confirm the field semantics before updating rather than parsing blindly.`
		);
	}

	if (!Array.isArray(payload.accounts)) {
		throw new CswapError('cswap output is missing the accounts array');
	}

	return {
		schemaVersion: SUPPORTED_SCHEMA_VERSION,
		activeAccountNumber:
			typeof payload.activeAccountNumber === 'number' ? payload.activeAccountNumber : undefined,
		accounts: payload.accounts as CswapAccount[]
	};
}

export function accountLabel(account: CswapAccount): string {
	return account.alias?.trim() || account.email?.split('@')[0] || `slot ${account.number}`;
}

/** 兩個窗口中較高的百分比，用來決定著色與 worst 格式。 */
export function peakPct(account: CswapAccount): number | undefined {
	const values = [account.usage?.fiveHour?.pct, account.usage?.sevenDay?.pct].filter(
		(v): v is number => typeof v === 'number'
	);
	return values.length ? Math.max(...values) : undefined;
}

/** `cswap switch` 的結果。`exitCode` 是 cswap 用來表達結果的主要管道。 */
export interface SwitchOutcome {
	/** 0 已切換｜1 錯誤｜2 無需動作｜3 沒有可用目標 */
	exitCode: number;
	switched: boolean;
	from?: string;
	to?: string;
	reason?: string;
	/** 無法解析 JSON 時保留原始輸出，讓錯誤訊息還有東西可講。 */
	raw?: string;
}

function accountRefText(value: unknown): string | undefined {
	if (typeof value === 'string') {
		return value;
	}
	if (value && typeof value === 'object') {
		const ref = value as Record<string, unknown>;
		const alias = typeof ref.alias === 'string' ? ref.alias : undefined;
		const email = typeof ref.email === 'string' ? ref.email : undefined;
		const num = typeof ref.number === 'number' ? `slot ${ref.number}` : undefined;
		return alias ?? email ?? num;
	}
	return undefined;
}

/**
 * 切換到指定帳號。**這會改變本機憑證與「目前是哪個帳號」**，只能由使用者明確操作觸發。
 *
 * 逾時給 30 秒而非讀取用的 25 秒：cswap 在啟用前會 freshen 目標 token
 * （10 分鐘內到期就先刷新），那一步會走網路。
 */
export async function switchAccount(
	executable: string,
	target: number | string,
	timeoutMs = 30_000
): Promise<SwitchOutcome> {
	const { stdout, stderr, exitCode } = await runCswap(
		executable,
		['switch', String(target), '--json'],
		timeoutMs
	);

	const text = stdout.trim();
	if (!text.startsWith('{')) {
		return {
			exitCode,
			switched: false,
			reason: stderr.trim() || undefined,
			raw: text || undefined
		};
	}

	let payload: Record<string, unknown>;
	try {
		payload = JSON.parse(text) as Record<string, unknown>;
	} catch {
		return { exitCode, switched: false, reason: 'cswap output is not valid JSON', raw: text };
	}

	const err = payload.error as Record<string, unknown> | undefined;
	const reason =
		typeof payload.reason === 'string'
			? payload.reason
			: err && typeof err.message === 'string'
				? err.message
				: stderr.trim() || undefined;

	return {
		exitCode,
		// 以 exitCode 為準：switched 欄位缺漏時 exit 0 仍代表切換成功。
		switched: typeof payload.switched === 'boolean' ? payload.switched : exitCode === 0,
		from: accountRefText(payload.from),
		to: accountRefText(payload.to),
		reason
	};
}

/** `cswap auto --once` 的結果。 */
export interface AutoOutcome {
	/** 0 已切換｜1 錯誤｜2 無需動作｜3 想切但沒有可用目標（兩個帳號都滿了） */
	exitCode: number;
	switchedTo?: string;
	reason?: string;
	/** 原始事件，寫進輸出面板用。 */
	events: Array<Record<string, unknown>>;
}

/**
 * 執行一次自動切換評估。
 *
 * 用 `--once` 而不是常駐的 `cswap auto`：後者是前景輪詢 loop，每個 VSCode 視窗
 * 都跑一份會變成多個引擎互搶。依 cswap 的 autoswitch.py，`--once` 的 cooldown 與
 * quarantine 存在共用檔案並以檔案鎖 read-modify-write，「so cron-driven
 * `cswap auto --once` ticks behave across processes」——正是多視窗要的協調方式。
 *
 * 逾時 60 秒：這一步可能要 freshen 目標 token，會走網路。
 */
export async function runAutoOnce(executable: string, timeoutMs = 60_000): Promise<AutoOutcome> {
	const { stdout, stderr, exitCode } = await runCswap(
		executable,
		['auto', '--once', '--json'],
		timeoutMs
	);

	// --json 是每行一個事件（JSONL），不是單一物件。
	const events: Array<Record<string, unknown>> = [];
	for (const line of stdout.split('\n')) {
		const text = line.trim();
		if (!text.startsWith('{')) {
			continue;
		}
		try {
			events.push(JSON.parse(text) as Record<string, unknown>);
		} catch {
			// 契約是 additive，壞掉的單行不該讓整次評估失敗。
		}
	}

	// 事件種類欄位在不同版本可能叫 event 或 kind，兩個都認。
	const kindOf = (e: Record<string, unknown>): string =>
		typeof e.event === 'string' ? e.event : typeof e.kind === 'string' ? e.kind : '';
	const textOf = (v: unknown): string | undefined => accountRefText(v);

	const switched = events.find((e) => kindOf(e) === 'switch');
	const problem = events.find((e) =>
		['error', 'all-exhausted', 'account-quarantined', 'no-switch'].includes(kindOf(e))
	);

	const reason =
		(problem && typeof problem.reason === 'string' && problem.reason) ||
		(problem && typeof problem.message === 'string' && problem.message) ||
		stderr.trim() ||
		undefined;

	return {
		exitCode,
		switchedTo: switched ? textOf(switched.to) : undefined,
		reason,
		events
	};
}

