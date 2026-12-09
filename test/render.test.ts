import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderView, shellShowsWhole, showViews } from "../src/render.ts";

/** The view of `value` printed as a server prints it, with spaces, and a newline. */
const view = (value: unknown) => renderView(`${JSON.stringify(value, null, 1).replaceAll("\n", "")}\n`);

describe("renderView", () => {
	test("prints an array of objects with the same keys as a table, one row each, and every other field once", () => {
		const rows = [
			{ id: "r1", name: "Ada", score: 3 },
			{ id: "r2", name: "Lin", score: 4.5 },
		];
		assert.equal(view({ success: true, rows, has_more: false }), "success: true\nrows[2]{id,name,score}:\n  r1,Ada,3\n  r2,Lin,4.5\nhas_more: false\n");
	});

	test("flattens nested objects with the same keys into dotted columns, quoting keys that are not one word", () => {
		const rows = [
			{ id: 1, cells: { "Request ID": "A-1", "a.b": "x" }, tags: ["vip"] },
			{ id: 2, cells: { "Request ID": "A-2", "a.b": "y" }, tags: [] },
		];
		assert.equal(view({ rows }), 'rows[2]{id,cells."Request ID",cells."a.b",tags}:\n  1,A-1,x,["vip"]\n  2,A-2,y,[]\n');
	});

	test("names a column with one value in every row once, empty or not, and drops nothing", () => {
		const users = [
			{ id: "u1", phone: null, tags: [], notes: "", verified: false, role: "end-user" },
			{ id: "u2", phone: null, tags: [], notes: "", verified: false, role: "end-user" },
		];
		assert.equal(view({ users }), 'users[2]{id} (every row also has phone=null, tags=[], notes="", verified=false, role=end-user):\n  u1\n  u2\n');
	});

	test("keeps the first column in the rows when every column has one value", () => {
		const rows = [
			{ id: "r1", status: "open" },
			{ id: "r1", status: "open" },
		];
		assert.equal(view({ rows }), "rows[2]{id} (every row also has status=open):\n  r1\n  r1\n");
	});

	test("quotes a value every row has that holds a parenthesis, a comma or a quote", () => {
		const rows = [
			{ id: 1, a: "(draft", b: "x)", c: "p, q", d: 'say "hi"' },
			{ id: 2, a: "(draft", b: "x)", c: "p, q", d: 'say "hi"' },
		];
		assert.equal(view({ rows }), 'rows[2]{id} (every row also has a="(draft", b="x)", c="p, q", d="say \\"hi\\""):\n  1\n  2\n');
	});

	test("lists items of an array whose objects differ, each under a dash", () => {
		assert.equal(view({ items: [{ a: 1 }, { b: { c: "d" } }, "e", []] }), "items[4]:\n  - a: 1\n  - b:\n      c: d\n  - e\n  - []\n");
	});

	test("lists items of an array whose objects have the same keys in another order, and names no column once for them", () => {
		assert.equal(view({ rows: [{ a: 1, b: 2 }, { b: 3, a: 4 }] }), "rows[2]:\n  - a: 1\n    b: 2\n  - b: 3\n    a: 4\n");
		const rows = [
			{ id: 1, cell: { x: "a", y: "b" } },
			{ id: 2, cell: { y: "b", x: "a" } },
		];
		assert.equal(view({ rows }), 'rows[2]{id,cell}:\n  1,{"x":"a","y":"b"}\n  2,{"y":"b","x":"a"}\n');
	});

	test("shows a string that holds JSON parsed, marked for fromjson", () => {
		const files = JSON.stringify([
			{ id: "f1", title: "Plan" },
			{ id: "f2", title: "Budget" },
		]);
		assert.equal(view({ results: [{ count: "2", files }] }), 'results[1]:\n  - count: "2"\n    files|fromjson[2]{id,title}:\n      f1,Plan\n      f2,Budget\n');
	});

	test("shows a string that holds JSON with a line break as a string, with its escapes", () => {
		const files = JSON.stringify([{ id: "f1" }, { id: "f2" }], null, 1);
		assert.equal(view({ files, cr: '{"a": 1,\r"b": 2}' }), `files: ${JSON.stringify(files)}\ncr: "{\\"a\\": 1,\\r\\"b\\": 2}"\n`);
	});

	test("quotes a cell that holds a comma, a newline or a quote, and a string that would read as another value", () => {
		const rows = [
			{ note: "a, b", code: "3", flag: "true", text: 'say "hi"' },
			{ note: "line\nbreak", code: "007", flag: "null", text: " padded" },
		];
		assert.equal(view({ rows }), 'rows[2]{note,code,flag,text}:\n  "a, b","3","true","say \\"hi\\""\n  "line\\nbreak","007","null"," padded"\n');
		assert.equal(view({ note: "a, b", quote: 'say "hi"', list: "- item", tag: "<b>", empty: "" }), 'note: a, b\nquote: say "hi"\nlist: "- item"\ntag: <b>\nempty: ""\n');
		assert.equal(view({ cut: "a \ud83d", whole: "a \u{1F600}" }), 'cut: "a \\ud83d"\nwhole: a \u{1F600}\n');
		assert.equal(renderView('{"k": "1e5", "n": 1e5, "sep": "a\u2028b"}\n'), 'k: "1e5"\nn: 1e5\nsep: "a\u2028b"\n');
		assert.equal(view({ tags: ["a,b", "c"] }), 'tags[2]: "a,b",c\n');
	});

	test("shows a list item's string that holds JSON as a string", () => {
		assert.equal(view({ items: [{ a: 1 }, JSON.stringify({ b: 2, c: 3 })] }), 'items[2]:\n  - a: 1\n  - "{\\"b\\":2,\\"c\\":3}"\n');
	});

	test("prints each number as the JSON spells it", () => {
		assert.equal(renderView('{"id": 12345678901234567890, "price": 1.0, "rate": 1e-05}\n'), "id: 12345678901234567890\nprice: 1.0\nrate: 1e-05\n");
	});

	test("gives no view of text that is no JSON object or array", () => {
		for (const text of ["wrote a\n", '"just a string"\n', "42\n", "{not json}\n", '{"a": 1}\n[image 1 attached: image/png]\n']) assert.equal(renderView(text), undefined, text);
	});

	test("gives no view that is not shorter than what the call printed", () => {
		assert.equal(renderView('{"a":"b"}\n'), "a: b\n");
		assert.equal(renderView("[]\n"), undefined);
		// [2]:\n  - [1]: 1\n  - [1]: 2\n
		assert.equal(renderView("[[1],[2]]\n"), undefined);
	});

	test("gives no view of an empty object, and shows one inside a result", () => {
		assert.equal(renderView("{}\n"), undefined);
		assert.equal(renderView("{  }\n"), undefined);
		assert.equal(view({ deleted: true, meta: {} }), "deleted: true\nmeta: {}\n");
	});

	test("quotes a list item that could read as a member", () => {
		assert.equal(view({ log: ["Note: retry later", { code: 429 }] }), 'log[2]:\n  - "Note: retry later"\n  - code: 429\n');
		assert.equal(view({ log: ["x[2]: a,b", "rows:", "a:b", { y: 1 }] }), 'log[4]:\n  - "x[2]: a,b"\n  - "rows:"\n  - a:b\n  - y: 1\n');
	});

	test("quotes a key that a jq path cannot spell bare", () => {
		const rows = [
			{ "content-type": "a", n: 1 },
			{ "content-type": "b", n: 2 },
		];
		assert.equal(view({ "foo-bar": 1, _x1: 2, rows }), '"foo-bar": 1\n_x1: 2\nrows[2]{"content-type",n}:\n  a,1\n  b,2\n');
	});

	test("gives no view of an object with an integer-like key, which JavaScript lists first, and leaves a string that holds one as it is", () => {
		assert.equal(renderView('{"30": "gold", "4": "silver", "17": "bronze", "note": "ranked best first"}\n'), undefined);
		assert.equal(renderView('{"ok": true, "ranks": {"2": "b", "1": "a"}}\n'), undefined);
		assert.equal(renderView('{"ranks": {"1": "a", "2": "b"}, "ok": true}\n'), undefined);
		assert.equal(renderView('{"ok": true, "ranks": "{\\"2\\": \\"b\\", \\"1\\": \\"a\\"}"}\n'), 'ok: true\nranks: "{\\"2\\": \\"b\\", \\"1\\": \\"a\\"}"\n');
	});

	test("gives no view of JSON that names a key twice, and leaves a string that holds such JSON as it is", () => {
		assert.equal(renderView('{"id": 1, "name": "Ada", "id": 2}\n'), undefined);
		assert.equal(renderView('{"ok": true, "row": {"a": 1, "\\u0061": 2}}\n'), undefined);
		assert.equal(renderView('{"ok": true, "row": "{\\"a\\": 1, \\"a\\": 2}"}\n'), 'ok: true\nrow: "{\\"a\\": 1, \\"a\\": 2}"\n');
		// A colon after a quote inside a string names no key.
		assert.equal(renderView('{"note": "say \\"a\\": 1", "b": "c\\":"}\n'), 'note: say "a": 1\nb: c":\n');
	});

	test("gives no view, and throws nothing, when the JSON is nested deeper than the stack lets the view recurse", () => {
		const deep = `${"[".repeat(2000)}{"a":1},1${"]".repeat(2000)}\n`;
		/** Calls `call` with `frames` more frames on the stack, so that some calls run out of stack while rendering. */
		const deeper = (frames: number, call: () => unknown): unknown => (frames === 0 ? call() : deeper(frames - 1, call));
		for (let frames = 0; frames < 12_000; frames += 50) assert.equal(deeper(frames, () => renderView(deep)), undefined, `${frames} frames`);
	});
});

describe("shellShowsWhole", () => {
	test("says no to a text Pi's shell would cut, over 2,000 lines or 50 KB", () => {
		assert.equal(shellShowsWhole('{"saved": true}\n'), true);
		assert.equal(shellShowsWhole("1\n".repeat(2001)), false);
		assert.equal(shellShowsWhole(`"${"x".repeat(51 * 1024)}"\n`), false);
	});
});

describe("showViews", () => {
	const printed = '{"a": 1, "b": 2}\n';

	test("replaces what a call printed where it starts a line, and leaves text it does not hold alone", () => {
		assert.equal(showViews(`before\n${printed}${printed}after\n`, [printed]), "before\na: 1\nb: 2\na: 1\nb: 2\nafter\n");
		assert.equal(showViews('{"a": 1, "b"\n', [printed]), '{"a": 1, "b"\n');
		assert.equal(showViews('{"a": 1}\n', ["wrote a\n"]), '{"a": 1}\n');
	});

	test("leaves what a call printed where a pipe prefixed its line", () => {
		assert.equal(showViews(`piped: ${printed}`, [printed]), `piped: ${printed}`);
	});

	test("shows the view with \\r\\n line ends where PowerShell passed the call's text on with them", () => {
		const pretty = '{\n  "a": 1,\n  "b": 2\n}\n';
		assert.equal(showViews('{"a": 1, "b": 2}\r\n{\r\n  "a": 1,\r\n  "b": 2\r\n}\r\nafter\r\n', [printed, pretty]), "a: 1\r\nb: 2\r\na: 1\r\nb: 2\r\nafter\r\n");
	});

	test("replaces the longest text a call printed where several start, and none inside it", () => {
		const inner = '{"b": 2}\n';
		const outer = `{"a": [\n${inner}]}\n`;
		assert.equal(showViews(outer + inner, [inner, outer]), "a[1]:\n  - b: 2\nb: 2\n");
		assert.equal(showViews(`${inner} \n`, [inner, `${inner} \n`]), "b: 2\n");
	});

	test("leaves a view as it is where another call printed the text of one of its rows", () => {
		const table = '{"rows": [{"x": {"a":1,"b":2}}, {"x": {"c":3}}]}\n';
		const row = '  {"a":1,"b":2}\n';
		assert.equal(showViews(table + row, [table, row]), 'rows[2]{x}:\n  {"a":1,"b":2}\n  {"c":3}\na: 1\nb: 2\n');
	});

	test("leaves the longest text a call printed as it is when it has no view, with what another call printed inside it", () => {
		const row = '    {"a": 1, "b": 2}\n';
		const ranked = `{\n  "30": "gold",\n  "items": [\n${row}  ]\n}\n`;
		assert.equal(showViews(ranked + row, [row, ranked]), `${ranked}a: 1\nb: 2\n`);
		const lines = `${printed}{"c": 3}\n`;
		assert.equal(showViews(printed + lines, [printed, lines]), `a: 1\nb: 2\n${lines}`);
	});

	test("leaves a text that ends no line where it is", () => {
		assert.equal(showViews(`${printed.trimEnd()} and more\n`, [printed.trimEnd()]), `${printed.trimEnd()} and more\n`);
	});

	test("puts a view with $ patterns in as it is", () => {
		assert.equal(showViews('{"p": "$&"}\n', ['{"p": "$&"}\n']), "p: $&\n");
	});
});
