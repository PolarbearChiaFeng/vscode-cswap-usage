/**
 * 狀態列不放任何圖形——它只顯示數字。
 *
 * 理由（見 README「為什麼狀態列只有數字」）：
 * status bar 用的是非等寬 UI 字型，拼接式長條在那裡不是缺陷就是風險；
 * 而狀態列要回答的是「哪個帳號還有額度」這種決定，決定用數字最精確。
 *
 * 圖形只出現在 tooltip，因為那裡可以用 code block 強制等寬，
 * eighth blocks 才會正確呈現與對齊。
 */

/** 目前啟用的帳號標記。 */
export const ACTIVE_MARKER = '▸';

/**
 * 帳號之間用豎線分隔，明確表達「刻意分組」而不是沒對齊。
 * 用 ASCII `|` 而不是全角 `｜`：介面是英文，全角豎線是同一個符號的 CJK 形式，
 * 在英文字串裡寬度與字重都不搭。左右各補一個空白取代全角字元自帶的間距。
 */
export const ACCOUNT_SEPARATOR = ' | ';

/** tooltip 長條的格數。 */
export const BAR_CELLS = 10;

/**
 * 左側部分填滿的方塊，U+258F ▏ 到 U+2589 ▉，加上滿格的 U+2588 █。
 * 每格再細分 8 級，所以 10 格能表現 80 級——這是水平文字長條的標準做法，
 * 而且實心方塊是滿格墨跡，不會像 ░▒▓ 那樣並排露縫。
 */
const PARTIAL_BLOCKS = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉'];

const FULL_BLOCK = '█';
const EMPTY_CELL = '░';

/** 以 eighth blocks 畫長條。回傳字串一律是 BAR_CELLS 個字元，所以每一列都對齊。 */
export function eighthBar(pct: number | undefined, cells = BAR_CELLS): string {
	if (typeof pct !== 'number') {
		return EMPTY_CELL.repeat(cells);
	}
	const total = (Math.min(100, Math.max(0, pct)) / 100) * cells;
	const fullCells = Math.floor(total);
	const eighths = Math.round((total - fullCells) * 8);

	let bar = FULL_BLOCK.repeat(Math.min(cells, fullCells));
	if (bar.length < cells && eighths > 0) {
		bar += eighths >= 8 ? FULL_BLOCK : PARTIAL_BLOCKS[eighths];
	}
	return bar + EMPTY_CELL.repeat(Math.max(0, cells - bar.length));
}

/** 全角字元佔兩欄。tooltip 的欄位靠這個補齊，不靠 Markdown 表格。 */
export function displayWidth(text: string): number {
	let width = 0;
	for (const ch of text) {
		const code = ch.codePointAt(0) ?? 0;
		const wide =
			(code >= 0x1100 && code <= 0x115f) ||
			(code >= 0x2e80 && code <= 0xa4cf) ||
			(code >= 0xac00 && code <= 0xd7a3) ||
			(code >= 0xf900 && code <= 0xfaff) ||
			(code >= 0xfe30 && code <= 0xfe6f) ||
			(code >= 0xff00 && code <= 0xff60) ||
			(code >= 0xffe0 && code <= 0xffe6);
		width += wide ? 2 : 1;
	}
	return width;
}

export function padEndWide(text: string, width: number): string {
	return text + ' '.repeat(Math.max(0, width - displayWidth(text)));
}

export function padStartWide(text: string, width: number): string {
	return ' '.repeat(Math.max(0, width - displayWidth(text))) + text;
}
