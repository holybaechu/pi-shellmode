// The compact view of a nested call's printed JSON, which the model reads in its place (src/index.ts). Pure: no I/O.
//
//   key: value              a scalar. A string is bare unless it could read as another value or holds a delimiter.
//   key:                    an object, its fields indented below it
//   key[3]: a,b,c           an array of scalars
//   key[3]{id,cells.Rule}:  an array of two or more objects with the same keys in the same order, one row each. Nested
//                           objects with the same keys in the same order become dotted columns. A column with one value
//                           in every row is named once, in the header. When every column has one value, the first stays.
//   key[3]:                 any other array, one `- ` item each
//   key|fromjson:           a field's one-line string that holds a JSON object or array with something in it, shown
//                           parsed: the JSON it holds, not the string's own spacing or escapes. Not in a table.
import { DEFAULT_MAX_BYTES, truncateTail } from "@earendil-works/pi-coding-agent";

/** A JSON number as its source spells it, as a JavaScript number would round a 20-digit id and respell 1.0. */
class Num {
	readonly text: string;
	constructor(text: string) {
		this.text = text;
	}
}

type Json = null | boolean | string | Num | Json[] | JsonObject;

interface JsonObject {
	[key: string]: Json;
}

const STEP = "  ";

/** A string never bare: empty, blank at an end, with a control character, a line separator or a lone surrogate, or one that reads as a number, a literal, quoted or bracketed text, or a list item. */
const NEVER_BARE = /^$|^\s|\s$|[\p{Cc}\p{Cs}\u2028\u2029]|^["[{-]|^(?:true|false|null)$|^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/u;
/** Also quoted in a list item, where it could read as a member. */
const ITEM = /: |:$/;
/** Also quoted in a table cell or an array of scalars, which commas separate. */
const CELL = /[,"]/;
/** Also quoted in the list of a table's shared values, which parentheses close. */
const SHARED = /[,"()]/;

/** Whether Pi's shell shows `text` whole, as it keeps at most the last 2,000 lines and 50 KB of the output. */
export function shellShowsWhole(text: string): boolean {
	return text.length <= DEFAULT_MAX_BYTES && !truncateTail(text).truncated;
}

/**
 * The view of `printed`, what a call printed, which ends with a newline: undefined unless `printed` is a JSON object or
 * array with something in it and the view is shorter. Its lines end as those of `printed` do.
 */
export function renderView(printed: string): string | undefined {
	const value = container(printed);
	if (value === undefined) return undefined;
	const lines: string[] = [];
	try {
		if (Array.isArray(value)) field("", value, "", lines);
		else members(value, "", lines);
	} catch (error) {
		// JSON nested deeper than the stack lets the view recurse.
		if (error instanceof RangeError) return undefined;
		throw error;
	}
	const end = printed.endsWith("\r\n") ? "\r\n" : "\n";
	const view = lines.map((line) => line + end).join("");
	return view.length < printed.length ? view : undefined;
}

/**
 * `text` with each text a call printed, which ends a line, replaced by its view where it starts a line, in one pass from
 * the start: where several start, the longest, which stays as it is when it has no view. A view is not read again.
 * PowerShell passes a captured or piped call's text on with `\r\n` line ends, and its view gets them too. A pipe that
 * prefixes each line, such as `sed 's/^/> /'`, leaves the printed text mid-line, and there it stays.
 */
export function showViews(text: string, printed: readonly string[]): string {
	const views = new Map<string, string>();
	for (const form of new Set(printed.flatMap((raw) => (raw.endsWith("\n") ? [raw, raw.replace(/\r?\n/g, "\r\n")] : [])))) {
		if (text.includes(form)) views.set(form, renderView(form) ?? form);
	}
	const forms = [...views.keys()].sort((a, b) => b.length - a.length);
	let shown = "";
	// Each step starts a line, as each form ends one.
	for (let at = 0; at < text.length; ) {
		const form = forms.find((form) => text.startsWith(form, at));
		const end = form === undefined ? text.indexOf("\n", at) + 1 || text.length : at + form.length;
		shown += form === undefined ? text.slice(at, end) : views.get(form);
		at = end;
	}
	return shown;
}

/** Keys that JavaScript lists first, in ascending order, whatever order the JSON gives them. */
const INDEX = /^(?:0|[1-9]\d*)$/;

/** A string in JSON text, and the colon after it when it names a member. */
const STRING = /"(?:[^"\\]|\\.)*"(\s*:)?/g;

/**
 * The value `text` holds as JSON, or undefined when it holds none, an object with an integer-like key, which JavaScript
 * lists first whatever order the JSON gives, or an object that names a key twice, of which JavaScript keeps one.
 */
function parse(text: string): Json | undefined {
	let members = 0;
	let indexed = false;
	try {
		const value = JSON.parse(text, (_key, value: unknown, context?: { source?: string }) => {
			if (typeof value === "number") return new Num(context?.source ?? String(value));
			if (typeof value === "object" && value !== null && !Array.isArray(value)) {
				const keys = Object.keys(value);
				members += keys.length;
				indexed ||= keys.some((key) => INDEX.test(key));
			}
			return value;
		}) as Json;
		const named = [...text.matchAll(STRING)].filter(([, colon]) => colon !== undefined).length;
		return indexed || named > members ? undefined : value;
	} catch {
		return undefined;
	}
}

/** The object or array with something in it that `text` holds as JSON, if it holds one. */
function container(text: string): Json[] | JsonObject | undefined {
	const value = /^\s*[[{]/.test(text) ? parse(text) : undefined;
	return isContainer(value) && Object.keys(value).length > 0 ? value : undefined;
}

function isObject(value: Json | undefined): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Num);
}

function isContainer(value: Json | undefined): value is Json[] | JsonObject {
	return Array.isArray(value) || isObject(value);
}

function members(object: JsonObject, indent: string, lines: string[]): void {
	for (const [key, value] of Object.entries(object)) field(keyText(key), value, indent, lines);
}

/** Writes `value` under `name`, which is empty for an array's item or a top-level array. */
function field(name: string, value: Json, indent: string, lines: string[]): void {
	const line = (text: string) => lines.push(`${indent}${name === "" ? "" : `${name}: `}${text}`);
	// Parsed, a string's own line breaks would not show.
	if (typeof value === "string" && name !== "" && !/[\r\n]/.test(value)) {
		const held = container(value);
		if (held !== undefined) return field(`${name}|fromjson`, held, indent, lines);
	}
	if (Array.isArray(value)) return array(name, value, indent, lines);
	// Without a name, the value is a list item.
	if (!isObject(value)) return void line(scalar(value, name === "" ? ITEM : undefined));
	if (Object.keys(value).length === 0) return void line("{}");
	if (name !== "") lines.push(`${indent}${name}:`);
	members(value, name === "" ? indent : indent + STEP, lines);
}

function array(name: string, items: Json[], indent: string, lines: string[]): void {
	if (items.length === 0) return void lines.push(`${indent}${name === "" ? "" : `${name}: `}[]`);
	const head = `${indent}${name}[${items.length}]`;
	if (items.every((item) => !isContainer(item))) return void lines.push(`${head}: ${items.map((item) => cell(item, CELL)).join(",")}`);
	if (sameKeys(items)) return table(head, items, indent, lines);
	lines.push(`${head}:`);
	for (const item of items) listItem(item, indent + STEP, lines);
}

/** `- ` and the item, whose other lines line up after the dash. */
function listItem(item: Json, indent: string, lines: string[]): void {
	const start = lines.length;
	const inner = indent + STEP;
	if (isObject(item) && Object.keys(item).length > 0) members(item, inner, lines);
	else field("", item, inner, lines);
	lines[start] = `${indent}- ${lines[start]!.slice(inner.length)}`;
}

interface Column {
	readonly path: readonly string[];
	readonly values: readonly Json[];
}

function table(head: string, rows: readonly JsonObject[], indent: string, lines: string[]): void {
	const all = columns(rows, []);
	const varying = all.filter(({ values }) => new Set(values.map(inline)).size > 1);
	const shown = varying.length > 0 ? varying : all.slice(0, 1);
	const shared = all.filter((column) => !shown.includes(column));
	const named = shared.length === 0 ? "" : ` (every row also has ${shared.map(({ path, values }) => `${pathText(path)}=${cell(values[0]!, SHARED)}`).join(", ")})`;
	lines.push(`${head}{${shown.map(({ path }) => pathText(path)).join(",")}}${named}:`);
	for (const row of rows.keys()) lines.push(`${indent}${STEP}${shown.map(({ values }) => cell(values[row]!, CELL)).join(",")}`);
}

/** The table's columns: each key of the first row, or the dotted columns of a key whose values are objects with the same keys in the same order. */
function columns(rows: readonly JsonObject[], path: readonly string[]): Column[] {
	return Object.keys(rows[0]!).flatMap((key) => {
		const values = rows.map((row) => row[key]!);
		return sameKeys(values) ? columns(values, [...path, key]) : [{ path: [...path, key], values }];
	});
}

/** Two or more objects with the same keys in the same order, of which there is at least one. */
function sameKeys(items: readonly Json[]): items is JsonObject[] {
	const [first] = items;
	if (items.length < 2 || !isObject(first)) return false;
	const keys = Object.keys(first);
	return keys.length > 0 && items.every((item) => isObject(item) && Object.keys(item).length === keys.length && Object.keys(item).every((key, index) => key === keys[index]));
}

/** A value in a row, an array of scalars or the shared values: a scalar, or else its JSON. */
function cell(value: Json, quoted: RegExp): string {
	return isContainer(value) ? inline(value) : scalar(value, quoted);
}

function scalar(value: null | boolean | string | Num, quoted?: RegExp): string {
	if (value instanceof Num) return value.text;
	if (typeof value !== "string") return String(value);
	return NEVER_BARE.test(value) || quoted?.test(value) ? JSON.stringify(value) : value;
}

/** A key as a jq path spells it: bare when `.key` reaches it, else quoted. */
function keyText(key: string): string {
	return /^[A-Za-z_]\w*$/.test(key) ? key : JSON.stringify(key);
}

function pathText(path: readonly string[]): string {
	return path.map(keyText).join(".");
}

/** Minified JSON, each number spelled as its source spells it. */
function inline(value: Json): string {
	if (value instanceof Num) return value.text;
	if (Array.isArray(value)) return `[${value.map(inline).join(",")}]`;
	if (isObject(value)) return `{${Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}:${inline(item)}`).join(",")}}`;
	return JSON.stringify(value);
}

