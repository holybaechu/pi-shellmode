// The compact view of a nested call's printed JSON, which the model reads in its place (src/index.ts). Pure: no I/O.
//
//   key: value              a scalar. A string is bare unless it could read as another value or holds a delimiter.
//   key:                    an object, its fields indented below it
//   key[3]: a,b,c           an array of scalars
//   key[3]{id,cells.Rule}:  an array of objects with the same keys, one row each. Nested objects with the same keys
//                           become dotted columns. A column with one value in every row is named once, after the header.
//   key[3]:                 any other array, one `- ` item each
//   key|fromjson:           a string that holds JSON, shown parsed
//   <same as --body>        a long value that repeats the call's --body

/** What one nested call printed, and the arguments the model typed for it. */
export interface Printed {
	readonly raw: string;
	readonly args: Readonly<Record<string, unknown>>;
}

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

/** A string at least this long that repeats an argument shows as a reference to its flag. */
const ECHO_MIN = 64;

const STEP = "  ";

/** A string never bare: empty, blank at an end, with a control character, or one that reads as a number, a literal, quoted or bracketed text, a reference, or a list item. */
const NEVER_BARE = /^$|^\s|\s$|[\p{Cc}\u2028\u2029]|^["[{<-]|^(?:true|false|null)$|^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/u;
/** Also quoted in a list item, where it could read as a member. */
const ITEM = /: |:$/;
/** Also quoted in a table cell or an array of scalars, which commas separate. */
const CELL = /[,"]/;
/** Also quoted in the list of a table's shared values, which parentheses close. */
const SHARED = /[,"()]/;

interface Context {
	readonly lines: string[];
	/** What stands for a value that repeats an argument, if it does. */
	readonly echo: (value: Json) => string | undefined;
}

/**
 * The view of `printed`, what a call printed, given the arguments the model typed for it: undefined unless `printed` is
 * a JSON object or array with something in it and the view is shorter. Its lines end as those of `printed` do.
 */
export function renderView(printed: string, args: Readonly<Record<string, unknown>>): string | undefined {
	const value = container(printed);
	if (value === undefined) return undefined;
	const cx: Context = { lines: [], echo: echoes(args) };
	try {
		if (Array.isArray(value)) field("", value, "", cx);
		else members(value, "", cx);
	} catch (error) {
		// JSON nested deeper than the stack lets the view recurse.
		if (error instanceof RangeError) return undefined;
		throw error;
	}
	const end = printed.endsWith("\r\n") ? "\r\n" : "\n";
	const view = `${cx.lines.join(end)}${printed.endsWith("\n") ? end : ""}`;
	return view.length < printed.length ? view : undefined;
}

/**
 * `text` with each call's printed text replaced by its view where it starts a line, the longest printed text first. A
 * view is rendered only for text that `text` holds. PowerShell passes a captured or piped call's text on with `\r\n`
 * line ends, and its view gets them too. A pipe that prefixes each line, such as `sed 's/^/> /'`, leaves the printed
 * text mid-line, and there it stays. So does text that two calls would show differently, as a view can refer to its
 * own call's flags.
 */
export function showViews(text: string, printed: readonly Printed[]): string {
	const views = new Map<string, string>();
	for (const { raw, args } of printed) {
		for (const form of new Set([raw, raw.replace(/\r?\n/g, "\r\n")])) {
			if (!text.includes(form)) continue;
			const view = renderView(form, args) ?? form;
			views.set(form, (views.get(form) ?? view) === view ? view : form);
		}
	}
	return [...views]
		.filter(([form, view]) => view !== form)
		.sort(([a], [b]) => b.length - a.length)
		.reduce((shown, [form, view]) => {
			const [first = "", ...rest] = shown.split(form);
			return rest.reduce((joined, part) => `${joined}${joined === "" || joined.endsWith("\n") ? view : form}${part}`, first);
		}, text);
}

/** The JSON `text` holds, minified, each number spelled as `text` spells it. Undefined when `text` is no JSON. */
export function minify(text: string): string | undefined {
	const value = parse(text);
	return value === undefined ? undefined : inline(value);
}

/** Keys that JavaScript lists first, in ascending order, whatever order the JSON gives them. */
const INDEX = /^(?:0|[1-9]\d*)$/;

/** The value `text` holds as JSON, or undefined when it holds none, or an object whose keys JavaScript would reorder. */
function parse(text: string): Json | undefined {
	let reordered = false;
	try {
		const value = JSON.parse(text, (_key, value: unknown, context?: { source?: string }) => {
			if (typeof value === "number") return new Num(context?.source ?? String(value));
			if (typeof value === "object" && value !== null && !Array.isArray(value)) reordered ||= Object.keys(value).some((key) => INDEX.test(key));
			return value;
		}) as Json;
		return reordered ? undefined : value;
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

function members(object: JsonObject, indent: string, cx: Context): void {
	for (const [key, value] of Object.entries(object)) field(keyText(key), value, indent, cx);
}

/** Writes `value` under `name`, which is empty for an array's item or a top-level array. */
function field(name: string, value: Json, indent: string, cx: Context): void {
	const line = (text: string) => cx.lines.push(`${indent}${name === "" ? "" : `${name}: `}${text}`);
	const reference = cx.echo(value);
	if (reference !== undefined) return void line(reference);
	if (typeof value === "string" && name !== "") {
		const held = container(value);
		if (held !== undefined) return field(`${name}|fromjson`, held, indent, cx);
	}
	if (Array.isArray(value)) return array(name, value, indent, cx);
	// Without a name, the value is a list item.
	if (!isObject(value)) return void line(scalar(value, name === "" ? ITEM : undefined));
	if (Object.keys(value).length === 0) return void line("{}");
	if (name !== "") cx.lines.push(`${indent}${name}:`);
	members(value, name === "" ? indent : indent + STEP, cx);
}

function array(name: string, items: Json[], indent: string, cx: Context): void {
	if (items.length === 0) return void cx.lines.push(`${indent}${name === "" ? "" : `${name}: `}[]`);
	const head = `${indent}${name}[${items.length}]`;
	if (items.every((item) => !isContainer(item))) return void cx.lines.push(`${head}: ${items.map((item) => cell(item, CELL, cx)).join(",")}`);
	if (sameKeys(items)) return table(head, items, indent, cx);
	cx.lines.push(`${head}:`);
	for (const item of items) listItem(item, indent + STEP, cx);
}

/** `- ` and the item, whose other lines line up after the dash. */
function listItem(item: Json, indent: string, cx: Context): void {
	const start = cx.lines.length;
	const inner = indent + STEP;
	if (isObject(item) && Object.keys(item).length > 0 && cx.echo(item) === undefined) members(item, inner, cx);
	else field("", item, inner, cx);
	cx.lines[start] = `${indent}- ${cx.lines[start]!.slice(inner.length)}`;
}

interface Column {
	readonly path: readonly string[];
	readonly values: readonly Json[];
}

function table(head: string, rows: readonly JsonObject[], indent: string, cx: Context): void {
	const all = columns(rows, []);
	const varying = all.filter(({ values }) => new Set(values.map(canonical)).size > 1);
	const shown = varying.length > 0 ? varying : all.slice(0, 1);
	const shared = all.filter((column) => !shown.includes(column));
	const named = shared.length === 0 ? "" : ` (every row also has ${shared.map(({ path, values }) => `${pathText(path)}=${cell(values[0]!, SHARED, cx)}`).join(", ")})`;
	cx.lines.push(`${head}{${shown.map(({ path }) => pathText(path)).join(",")}}${named}:`);
	for (const row of rows.keys()) cx.lines.push(`${indent}${STEP}${shown.map(({ values }) => cell(values[row]!, CELL, cx)).join(",")}`);
}

/** The table's columns: each key of the first row, or the dotted columns of a key whose values are objects with the same keys. */
function columns(rows: readonly JsonObject[], path: readonly string[]): Column[] {
	return Object.keys(rows[0]!).flatMap((key) => {
		const values = rows.map((row) => row[key]!);
		return sameKeys(values) ? columns(values, [...path, key]) : [{ path: [...path, key], values }];
	});
}

/** Two or more objects with the same keys, of which there is at least one. */
function sameKeys(items: readonly Json[]): items is JsonObject[] {
	const [first] = items;
	if (items.length < 2 || !isObject(first)) return false;
	const keys = Object.keys(first);
	return keys.length > 0 && items.every((item) => isObject(item) && Object.keys(item).length === keys.length && keys.every((key) => Object.hasOwn(item, key)));
}

/** A value in a row, an array of scalars or the shared values: a reference, a scalar, or else its JSON. */
function cell(value: Json, quoted: RegExp, cx: Context): string {
	return cx.echo(value) ?? (isContainer(value) ? inline(value) : scalar(value, quoted));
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

/** JSON whose objects list their keys in order, to compare values. Arguments are plain JavaScript. */
function canonical(value: unknown): string {
	if (value instanceof Num) return value.text;
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	if (typeof value === "object" && value !== null) {
		const object = value as Readonly<Record<string, unknown>>;
		return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`).join(",")}}`;
	}
	return JSON.stringify(value) ?? "null";
}

/**
 * What stands for a value that repeats a long argument: `<same as --body>` for the same value, a string with the
 * argument inside it as its parts around `<same as --body>`, and the start of an argument as
 * `<first 98 characters of --body>`. Shorter values, and every value of other types, stand for themselves.
 */
function echoes(args: Readonly<Record<string, unknown>>): (value: Json) => string | undefined {
	const sent = Object.entries(args).filter(([, value]) => typeof value === "string" ? value.length >= ECHO_MIN : typeof value === "object" && value !== null);
	if (sent.length === 0) return () => undefined;
	const whole = new Map(sent.map(([key, value]) => [canonical(value), `<same as --${key}>`] as const).reverse());
	const texts = sent.filter((entry): entry is [string, string] => typeof entry[1] === "string").sort((a, b) => b[1].length - a[1].length);
	return (value) => {
		if (value === null || typeof value === "boolean" || value instanceof Num) return undefined;
		if ((typeof value === "string" ? value : inline(value)).length < ECHO_MIN) return undefined;
		const same = whole.get(canonical(value));
		if (same !== undefined || typeof value !== "string") return same;
		for (const [key, text] of texts) {
			if (value.includes(text)) {
				return value
					.split(text)
					.flatMap((part, index) => [...(index > 0 ? [`<same as --${key}>`] : []), ...(part === "" ? [] : [JSON.stringify(part)])])
					.join(" + ");
			}
			if (text.startsWith(value)) return `<first ${[...value].length} characters of --${key}>`;
		}
		return undefined;
	};
}
