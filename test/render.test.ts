import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderView, showViews } from "../src/render.ts";

/** The view of `value` printed as a server prints it, with spaces, and a newline. */
const view = (value: unknown, args: Record<string, unknown> = {}) => renderView(`${JSON.stringify(value, null, 1).replaceAll("\n", "")}\n`, args);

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

	test("lists items of an array whose objects differ, each under a dash", () => {
		assert.equal(view({ items: [{ a: 1 }, { b: { c: "d" } }, "e", []] }), "items[4]:\n  - a: 1\n  - b:\n      c: d\n  - e\n  - []\n");
	});

	test("shows a string that holds JSON parsed, marked for fromjson", () => {
		const files = JSON.stringify([
			{ id: "f1", title: "Plan" },
			{ id: "f2", title: "Budget" },
		]);
		assert.equal(view({ results: [{ count: "2", files }] }), 'results[1]:\n  - count: "2"\n    files|fromjson[2]{id,title}:\n      f1,Plan\n      f2,Budget\n');
	});

	test("shows a long value the call sent as a reference to its flag, and keeps short values and ids", () => {
		const body = "Hello team,\n\nThe quarterly review moves to Friday at 10:00 UTC. Bring your numbers.\n\nThanks.";
		const values = { "Request ID": "GDPR-001", Action: "Purged the tickets and deleted the user record" };
		const args = { to: "team@example.com", body, values, id: "m1" };
		const message = { id: "m1", to: ["team@example.com"], body_plain: body, body_html: `<p>${body}</p>`, snippet: body.slice(0, 70), cells: values };
		assert.equal(
			view({ message }, args),
			[
				"message:",
				"  id: m1",
				"  to[1]: team@example.com",
				"  body_plain: <same as --body>",
				'  body_html: "<p>" + <same as --body> + "</p>"',
				"  snippet: <first 70 characters of --body>",
				"  cells: <same as --values>",
				"",
			].join("\n"),
		);
	});

	test("quotes a cell that holds a comma, a newline or a quote, and a string that would read as another value", () => {
		const rows = [
			{ note: "a, b", code: "3", flag: "true", text: 'say "hi"' },
			{ note: "line\nbreak", code: "007", flag: "null", text: " padded" },
		];
		assert.equal(view({ rows }), 'rows[2]{note,code,flag,text}:\n  "a, b","3","true","say \\"hi\\""\n  "line\\nbreak","007","null"," padded"\n');
		assert.equal(view({ note: "a, b", quote: 'say "hi"', list: "- item", ref: "<b>", empty: "" }), 'note: a, b\nquote: say "hi"\nlist: "- item"\nref: "<b>"\nempty: ""\n');
		assert.equal(view({ cut: "a \ud83d", whole: "a \u{1F600}" }), 'cut: "a \\ud83d"\nwhole: a \u{1F600}\n');
	});

	test("prints each number as the JSON spells it", () => {
		assert.equal(renderView('{"id": 12345678901234567890, "price": 1.0, "rate": 1e-05}\n', {}), "id: 12345678901234567890\nprice: 1.0\nrate: 1e-05\n");
	});

	test("gives no view of text that is no JSON object or array", () => {
		for (const text of ["wrote a\n", '"just a string"\n', "42\n", "{not json}\n", '{"a": 1}\n[image 1 attached: image/png]\n']) assert.equal(renderView(text, {}), undefined, text);
	});

	test("gives no view that is not shorter than what the call printed", () => {
		assert.equal(renderView('{"a":"b"}\n', {}), "a: b\n");
		assert.equal(renderView("[]\n", {}), undefined);
		// [2]:\n  - [1]: 1\n  - [1]: 2\n
		assert.equal(renderView("[[1],[2]]\n", {}), undefined);
	});

	test("gives no view of an empty object, and shows one inside a result", () => {
		assert.equal(renderView("{}\n", {}), undefined);
		assert.equal(renderView("{  }\n", {}), undefined);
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

	test("gives no view of an object whose integer-like keys JavaScript would reorder, and leaves a string that holds one as it is", () => {
		assert.equal(renderView('{"30": "gold", "4": "silver", "17": "bronze", "note": "ranked best first"}\n', {}), undefined);
		assert.equal(renderView('{"ok": true, "ranks": {"2": "b", "1": "a"}}\n', {}), undefined);
		assert.equal(renderView('{"ok": true, "ranks": "{\\"2\\": \\"b\\", \\"1\\": \\"a\\"}"}\n', {}), 'ok: true\nranks: "{\\"2\\": \\"b\\", \\"1\\": \\"a\\"}"\n');
	});

	test("gives no view, and throws nothing, when the JSON is nested deeper than the stack lets the view recurse", () => {
		const deep = `${"[".repeat(2000)}{"a":1},1${"]".repeat(2000)}\n`;
		/** Calls `call` with `frames` more frames on the stack, so that some calls run out of stack while rendering. */
		const deeper = (frames: number, call: () => unknown): unknown => (frames === 0 ? call() : deeper(frames - 1, call));
		for (let frames = 0; frames < 12_000; frames += 50) assert.equal(deeper(frames, () => renderView(deep, {})), undefined, `${frames} frames`);
	});
});

describe("showViews", () => {
	const printed = { raw: '{"a": 1, "b": 2}\n', args: {} };

	test("replaces what a call printed where it starts a line, and leaves text it does not hold alone", () => {
		assert.equal(showViews(`before\n${printed.raw}${printed.raw}after\n`, [printed]), "before\na: 1\nb: 2\na: 1\nb: 2\nafter\n");
		assert.equal(showViews('{"a": 1, "b"\n', [printed]), '{"a": 1, "b"\n');
		assert.equal(showViews('{"a": 1}\n', [{ raw: "wrote a\n", args: {} }]), '{"a": 1}\n');
	});

	test("leaves what a call printed where a pipe prefixed its line", () => {
		assert.equal(showViews(`piped: ${printed.raw}`, [printed]), `piped: ${printed.raw}`);
	});

	test("shows the view with \\r\\n line ends where PowerShell passed the call's text on with them", () => {
		const pretty = { raw: '{\n  "a": 1,\n  "b": 2\n}\n', args: {} };
		assert.equal(showViews('{"a": 1, "b": 2}\r\n{\r\n  "a": 1,\r\n  "b": 2\r\n}\r\nafter\r\n', [printed, pretty]), "a: 1\r\nb: 2\r\na: 1\r\nb: 2\r\nafter\r\n");
	});

	test("replaces a longer printed text before one it holds", () => {
		const inner = { raw: '{"b": 2}\n', args: {} };
		const outer = { raw: `{"a": [\n${inner.raw}]}\n`, args: {} };
		assert.equal(showViews(outer.raw + inner.raw, [inner, outer]), "a[1]:\n  - b: 2\nb: 2\n");
	});

	test("leaves what two calls printed alike but would show differently", () => {
		const body = "The quarterly review moves to Friday at 10:00 UTC. Bring your numbers.";
		const raw = `{"body": "${body}"}\n`;
		const echoed = { raw, args: { body } };
		assert.equal(showViews(raw + raw, [echoed, { raw, args: {} }]), raw + raw);
		assert.equal(showViews(raw + raw, [echoed, echoed]), "body: <same as --body>\nbody: <same as --body>\n");
	});

	test("puts a view with $ patterns in as it is", () => {
		assert.equal(showViews('{"p": "$&"}\n', [{ raw: '{"p": "$&"}\n', args: {} }]), "p: $&\n");
	});
});
