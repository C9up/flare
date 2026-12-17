import { describe, expect, expectTypeOf, it } from "vitest";
import {
	createError,
	Exception,
	format,
	InvalidArgumentsException,
	RuntimeException,
} from "../src/index.js";

describe("Exception", () => {
	it("reads code, status, help and message from the subclass statics", () => {
		class E_FILE_NOT_FOUND extends Exception {
			static override status = 404;
			static override code = "E_FILE_NOT_FOUND";
			static override help = "Check the path";
			static override message = "File not found";
		}
		const error = new E_FILE_NOT_FOUND();
		expect(error).toBeInstanceOf(Error);
		expect(error).toBeInstanceOf(Exception);
		expect(error).toMatchObject({
			name: "E_FILE_NOT_FOUND",
			message: "File not found",
			code: "E_FILE_NOT_FOUND",
			status: 404,
			help: "Check the path",
		});
	});

	it("lets the constructor override the message, the code and the status", () => {
		class Base extends Exception {
			static override code = "E_BASE";
		}
		const error = new Base("custom", { code: "E_OTHER", status: 409 });
		expect(error).toMatchObject({
			message: "custom",
			code: "E_OTHER",
			status: 409,
		});
	});

	it("defaults to status 500, no code and no help", () => {
		const error = new Exception("boom");
		expect(error.status).toBe(500);
		expect("code" in error).toBe(false);
		expect("help" in error).toBe(false);
		expect(error.toString()).toBe("Exception: boom");
	});

	it("keeps the cause", () => {
		const cause = new Error("root");
		expect(new Exception("wrapped", { cause }).cause).toBe(cause);
	});

	it("prints the code in toString and the class name as its tag", () => {
		class E_X extends Exception {
			static override code = "E_X";
		}
		const error = new E_X("bad");
		expect(error.toString()).toBe("E_X [E_X]: bad");
		expect(Object.prototype.toString.call(error)).toBe("[object E_X]");
	});

	it("starts the stack at the throw, not inside the constructor", () => {
		function thrower(): never {
			throw new RuntimeException("here");
		}
		try {
			thrower();
		} catch (error) {
			expect(error).toBeInstanceOf(RuntimeException);
			expect(String(error instanceof Error ? error.stack : "")).toContain(
				"thrower",
			);
		}
	});

	it("ships the two generic exceptions", () => {
		expect(new RuntimeException("x")).toMatchObject({
			code: "E_RUNTIME_EXCEPTION",
			status: 500,
		});
		expect(new InvalidArgumentsException("x")).toMatchObject({
			code: "E_INVALID_ARGUMENTS_EXCEPTION",
			status: 500,
		});
	});
});

describe("createError", () => {
	const E_RESOURCE_NOT_FOUND = createError<[number]>(
		"Unable to find resource with id %d",
		"E_RESOURCE_NOT_FOUND",
		404,
	);

	it("builds a class whose instances carry the code, the status and the formatted message", () => {
		const error = new E_RESOURCE_NOT_FOUND([42]);
		expect(error).toBeInstanceOf(E_RESOURCE_NOT_FOUND);
		expect(error).toBeInstanceOf(Exception);
		expect(error).toMatchObject({
			name: "Exception",
			message: "Unable to find resource with id 42",
			code: "E_RESOURCE_NOT_FOUND",
			status: 404,
		});
		expect(E_RESOURCE_NOT_FOUND.code).toBe("E_RESOURCE_NOT_FOUND");
		expect(E_RESOURCE_NOT_FOUND.status).toBe(404);
	});

	it("passes the cause through", () => {
		const cause = new Error("db down");
		expect(new E_RESOURCE_NOT_FOUND([1], { cause }).cause).toBe(cause);
	});

	it("defaults to status 500 and takes no arguments for a message without placeholders", () => {
		const E_NOT_BOOTED = createError("Used before boot", "E_NOT_BOOTED");
		const error = new E_NOT_BOOTED();
		expect(error).toMatchObject({
			message: "Used before boot",
			code: "E_NOT_BOOTED",
			status: 500,
		});
	});

	it("types the placeholder values", () => {
		expectTypeOf(E_RESOURCE_NOT_FOUND).constructorParameters.toEqualTypeOf<
			[args: [number], options?: ErrorOptions]
		>();
	});

	it("makes two classes from two calls, so instanceof tells them apart", () => {
		const A = createError("a", "E_A");
		const B = createError("b", "E_B");
		expect(new A()).not.toBeInstanceOf(B);
	});
});

describe("format", () => {
	it("fills each placeholder type", () => {
		expect(format("%s|%d|%i|%f|%j|%%", ["a", "4", 4.7, "1.5", { a: 1 }])).toBe(
			'a|4|4|1.5|{"a":1}|%',
		);
	});

	it("leaves a placeholder with no value and appends the values left over", () => {
		expect(format("%s and %s", ["one"])).toBe("one and %s");
		expect(format("value", ["extra", 2])).toBe("value extra 2");
	});

	it("writes objects, bigints, symbols and functions readably", () => {
		expect(format("%s", [{ a: 1 }])).toBe("{ a: 1 }");
		expect(format("%d %s", [10n, 5n])).toBe("10n 5n");
		expect(format("%s", [Symbol("x")])).toBe("Symbol(x)");
		expect(format("%o", [function named() {}])).toBe("[Function: named]");
		expect(format("%O", ["text"])).toBe("'text'");
	});

	it("writes built-in objects, classes and functions as util.format does", () => {
		const rejected = Promise.reject(new Error("no"));
		rejected.catch(() => {});
		class Point {
			readonly x = 1;
		}
		class Point3 extends Point {}
		const written: Array<[unknown, string]> = [
			[/a+b/gi, "/a+b/gi"],
			[Object.assign(/x/, { at: 1 }), "/x/ { at: 1 }"],
			[new Uint8Array([1, 2, 255]), "Uint8Array(3) [ 1, 2, 255 ]"],
			[new Float64Array(0), "Float64Array(0) []"],
			[new BigInt64Array([1n, -2n]), "BigInt64Array(2) [ 1n, -2n ]"],
			[
				Object.assign(new Number(3), { unit: "kg" }),
				"[Number: 3] { unit: 'kg' }",
			],
			[new String("ab"), "[String: 'ab']"],
			[new Boolean(false), "[Boolean: false]"],
			[Object(Symbol("s")), "[Symbol: Symbol(s)]"],
			[Object(5n), "[BigInt: 5n]"],
			[new WeakMap(), "WeakMap { <items unknown> }"],
			[new WeakSet(), "WeakSet { <items unknown> }"],
			[
				new Uint8Array([0, 15, 255]).buffer,
				"ArrayBuffer { [Uint8Contents]: <00 0f ff>, [byteLength]: 3 }",
			],
			[
				new ArrayBuffer(0),
				"ArrayBuffer { [Uint8Contents]: <>, [byteLength]: 0 }",
			],
			[Point, "[class Point]"],
			[Point3, "[class Point3 extends Point]"],
			[class {}, "[class (anonymous)]"],
			[class extends Point {}, "[class (anonymous) extends Point]"],
			[() => {}, "[Function (anonymous)]"],
			[() => {}, "[Function (anonymous)]"],
			[async function load() {}, "[AsyncFunction: load]"],
			[function* walk() {}, "[GeneratorFunction: walk]"],
			[
				{ re: /x/, list: new Int16Array(2), box: new Boolean(true) },
				"{ re: /x/, list: Int16Array(2) [ 0, 0 ], box: [Boolean: true] }",
			],
			// A promise's state cannot be read without util.inspect's engine hook.
			[rejected, "Promise { <unknown> }"],
		];
		for (const [value, text] of written)
			expect(format("%O", [value])).toBe(text);
		expect(format("%s", [/x/])).toBe("/x/");
		expect(format("%O", [new RegExp("a".repeat(10_002))])).toMatch(
			/a\.\.\. 4 more characters$/,
		);
	});

	it("does not loop on a circular object", () => {
		const loop: { self?: unknown } = {};
		loop.self = loop;
		expect(format("%j", [loop])).toBe('{"self":"[Circular]"}');
	});

	it("writes an object reached twice without a cycle both times", () => {
		const leaf = { status: "ready" };
		expect(format("%j", [{ latest: leaf, previous: leaf }])).toBe(
			'{"latest":{"status":"ready"},"previous":{"status":"ready"}}',
		);
		expect(format("%j", [[leaf, [leaf]]])).toBe(
			'[{"status":"ready"},[{"status":"ready"}]]',
		);
		const node: { leaf: object; children: unknown[] } = {
			leaf,
			children: [],
		};
		node.children.push({ leaf, parent: node });
		expect(format("%j", [node])).toBe(
			'{"leaf":{"status":"ready"},"children":[{"leaf":{"status":"ready"},"parent":"[Circular]"}]}',
		);
	});

	it("drops %c, which only styles a browser console", () => {
		expect(format("%cbold", ["color: red"])).toBe("bold");
	});

	it("writes an object as util.inspect does, to its depth", () => {
		const user = {
			id: 1,
			profile: { email: "a@b", passwordHash: "$argon2id$secret" },
		};
		// %s goes one level in, as util.format does: nested fields stay out.
		expect(format("Invalid user %s", [user])).toBe(
			"Invalid user { id: 1, profile: [Object] }",
		);
		const nested = { a: { b: { c: { d: { e: { f: 1 } } } } } };
		expect(format("%O", [nested])).toBe("{ a: { b: { c: [Object] } } }");
		expect(format("%o", [nested])).toBe(
			"{ a: { b: { c: { d: { e: [Object] } } } } }",
		);
		expect(format("x", [nested])).toBe("x { a: { b: { c: [Object] } } }");
		expect(format("%s", [[1, [2, [3]]]])).toBe("[ 1, [Array] ]");
		class Point {
			x = 1;
		}
		expect(format("%O", [{ point: new Point(), at: new Date(0) }])).toBe(
			"{ point: Point { x: 1 }, at: 1970-01-01T00:00:00.000Z }",
		);
		expect(
			format("%O", [
				{ "a-b": "it's\nhere", n: null, u: undefined, z: -0, big: 5n },
			]),
		).toBe(`{ 'a-b': "it's\\nhere", n: null, u: undefined, z: -0, big: 5n }`);
		const withGetter = {
			get secret(): string {
				throw new Error("never read");
			},
		};
		expect(format("%O", [withGetter])).toBe("{ secret: [Getter] }");
		const loop: { self?: unknown } = {};
		loop.self = loop;
		expect(format("%O", [loop])).toBe("{ self: [Circular] }");
	});

	it("never throws, whatever a value does when read", () => {
		const evil = {
			valueOf(): number {
				throw new Error("valueOf");
			},
			toString(): string {
				throw new Error("toString");
			},
		};
		// util.format throws here; flare writes NaN rather than replace the
		// error being built.
		expect(format("%d %i %f", [evil, evil, evil])).toBe("NaN NaN NaN");
		expect(format("%s", [evil])).toBe(
			"{ valueOf: [Function: valueOf], toString: [Function: toString] }",
		);
		expect(format("%j", [evil])).toBe("{}");

		const badStack = new Error("lost");
		Object.defineProperty(badStack, "stack", {
			get(): string {
				throw new Error("stack");
			},
		});
		expect(format("%o", [badStack])).toBe("[Error: lost]");
		const badToString = new Error("lost");
		badToString.toString = () => {
			throw new Error("toString");
		};
		expect(format("%s", [badToString])).toMatch(/^Error: lost\n/);

		class Nameless {
			static get name(): string {
				throw new Error("name");
			}
			readonly kind = "nameless";
		}
		expect(format("x", [Nameless])).toBe("x [class (anonymous)]");
		expect(format("%O", [new Nameless()])).toBe("{ kind: 'nameless' }");

		const hostile = new Proxy(
			{},
			{
				ownKeys(): never {
					throw new Error("ownKeys");
				},
			},
		);
		expect(format("%O and %s", [hostile, "more"])).toBe(
			"[Unserializable] and more",
		);
		expect(format("x", [hostile])).toBe("x [Unserializable]");

		const E_BAD = createError<[unknown]>("bad %d", "E_BAD", 400);
		const error = new E_BAD([evil]);
		expect(error).toBeInstanceOf(E_BAD);
		expect(error.message).toBe("bad NaN");
		expect(error.status).toBe(400);
	});

	it("writes an error under %s with its stack, as util.format does", () => {
		const plain = new Error("x");
		expect(format("%s", [plain])).toBe(plain.stack);
		// A class that kept the name Error is named as util.inspect names it.
		class Broken extends Error {}
		const mine = new Broken("m");
		Object.defineProperty(mine, "stack", {
			value: "Error: m\n    at here (file.js:1:1)",
		});
		expect(format("%s", [mine])).toBe(
			"Broken [Error]: m\n    at here (file.js:1:1)",
		);
		const coded = Object.assign(new Error("p"), { code: "E_X" });
		expect(format("%s", [coded])).toBe(`${coded.stack} { code: 'E_X' }`);
		const caused = new Error("c", { cause: { secret: { x: 1 } } });
		expect(format("%s", [caused])).toBe(
			`${caused.stack} { [cause]: [Object] }`,
		);
		expect(format("%O", [{ error: plain }])).toBe(`{ error: ${plain.stack} }`);
		const many = new AggregateError([new Error("a")], "all");
		expect(format("%s", [many])).toMatch(/ \{ \[errors\]: \[Array\] \}$/);
		// A toString of its own is what %s writes, an Exception's included.
		const E_DOWN = createError("down", "E_DOWN", 503);
		const down = new E_DOWN();
		expect(format("%s", [down])).toBe(down.toString());
		expect(format("%s", [down])).toMatch(/\[E_DOWN\]: down$/);
		class Money {
			toString(): string {
				return "12 EUR";
			}
		}
		expect(format("%s", [new Money()])).toBe("12 EUR");
		expect(format("%s %s", [-0, 0])).toBe("-0 0");
	});

	it("writes the entries of a Map and a Set", () => {
		expect(format("%o", [new Map([[1, 2]])])).toBe("Map(1) { 1 => 2 }");
		expect(format("%s", [new Map([[1, 2]])])).toBe("Map(1) { 1 => 2 }");
		expect(format("%o", [new Set([1])])).toBe("Set(1) { 1 }");
		expect(format("%s", [new Set([1, "a"])])).toBe("Set(2) { 1, 'a' }");
		expect(format("%O", [new Map([["a", { b: 1 }]])])).toBe(
			"Map(1) { 'a' => { b: 1 } }",
		);
		expect(format("%O", [{ m: new Map([[1, { a: { b: 1 } }]]) }])).toBe(
			"{ m: Map(1) { 1 => { a: [Object] } } }",
		);
		expect(format("%s", [{ m: new Map(), s: new Set([1]), o: {} }])).toBe(
			"{ m: Map(0) {}, s: [Set], o: {} }",
		);
		expect(format("%O", [Object.assign(new Map([[1, 2]]), { extra: 3 })])).toBe(
			"Map(1) { 1 => 2, extra: 3 }",
		);
		class Registry extends Map<number, number> {}
		expect(format("%O", [new Registry([[1, 2]])])).toBe(
			"Registry(1) [Map] { 1 => 2 }",
		);
		const loop = new Map<unknown, unknown>();
		loop.set(loop, loop);
		expect(format("%O", [loop])).toBe("Map(1) { [Circular] => [Circular] }");
		expect(
			format("%O", [new Set(Array.from({ length: 102 }, (_, item) => item))]),
		).toMatch(/, 99, \.\.\. 2 more items \}$/);
		// Map.prototype without a Map behind it: an object, as util.inspect writes it.
		expect(format("%O", [Object.create(Map.prototype)])).toBe("Map {}");
	});

	it("lists symbol keys and writes keys as util.inspect does", () => {
		expect(format("%o", [{ [Symbol("k")]: 1 }])).toBe("{ Symbol(k): 1 }");
		expect(format("%O", [{ a: 1, [Symbol("k")]: 1, [Symbol()]: 2 }])).toBe(
			"{ a: 1, Symbol(k): 1, Symbol(): 2 }",
		);
		expect(format("%O", [{ [Symbol("it's\n")]: 1 }])).toBe(
			"{ Symbol(it\\'s\\n): 1 }",
		);
		const hidden = { a: 1 };
		Object.defineProperty(hidden, Symbol("h"), { value: 1, enumerable: false });
		expect(format("%O", [hidden])).toBe("{ a: 1 }");
		expect(format("%O", [Object.assign([1, 2], { [Symbol("s")]: 3 })])).toBe(
			"[ 1, 2, Symbol(s): 3 ]",
		);
		expect(
			format("%O", [{ $a: 1, ["__proto__"]: 2, ok_1: "\x1b[0m\x85\ud800" }]),
		).toBe("{ '$a': 1, ['__proto__']: 2, ok_1: '\\x1B[0m\\x85\\ud800' }");
	});

	it("bounds what a value writes, however its objects are shared", () => {
		let node: object = { leaf: true };
		for (let level = 0; level < 22; level++) node = { a: node, b: node };
		// 23 objects, 4 million paths: the message stays small.
		expect(format("%s", [node])).toBe("{ a: [Object], b: [Object] }");
		for (const spec of ["%o", "%O", "%j"]) {
			expect(format(spec, [node]).length).toBeLessThan(12_000);
		}
		expect(format("x", [node]).length).toBeLessThan(12_000);
		const E_CONFIG = createError("Invalid config: %j", "E_CONFIG", 400);
		expect(new E_CONFIG([node]).message.length).toBeLessThan(12_000);
		expect(format("%j", [node])).toMatch(/"\.\.\."/);
		// 30 keys sharing one object of 30 keys, sharing one of 30: 27,000
		// entries within %O's depth, cut once the budget is spent.
		const fan = (inner: unknown) =>
			Object.fromEntries(
				Array.from({ length: 30 }, (_, key) => [`key${key}`, inner]),
			);
		const wide = format("%O", [fan(fan(fan("leaf")))]);
		expect(wide.length).toBeLessThan(12_000);
		expect(wide).toMatch(/\.\.\. \}, \.\.\. \}$/);

		expect(format("%O", [Array.from({ length: 102 }, () => 0)])).toMatch(
			/, 0, \.\.\. 2 more items \]$/,
		);
		let shared: unknown = new Map([["leaf", 1]]);
		for (let level = 0; level < 22; level++)
			shared = new Map([
				["a", shared],
				["b", new Set([shared])],
			]);
		for (const spec of ["%s", "%o", "%O", "%j"]) {
			expect(format(spec, [shared]).length).toBeLessThan(12_000);
		}
		expect(
			format("%O", [new Set(Array.from({ length: 1_000_000 }, (_, n) => n))]),
		).toMatch(/, 99, \.\.\. 999900 more items \}$/);
		expect(format("%O", [["x".repeat(10_005)]])).toMatch(
			/x'\.\.\. 5 more characters \]$/,
		);
	});

	it("names subclasses, null prototypes and tags as util.inspect does", () => {
		class Weight extends Number {}
		class Pattern extends RegExp {}
		const tagged = new Number(4);
		Object.defineProperty(tagged, Symbol.toStringTag, { value: "Kilos" });
		const bare = Object.assign(Object.create(null), { a: 1 });
		const bag = Object.assign(Object.create(null), { a: 1 });
		Object.defineProperty(bag, Symbol.toStringTag, { value: "Bag" });
		const tool = function sharpen() {};
		Object.defineProperty(tool, Symbol.toStringTag, { value: "Tool" });
		const written: Array<[unknown, string]> = [
			[new Weight(3), "[Number (Weight): 3]"],
			[
				Object.setPrototypeOf(new Number(3), null),
				"[Number (null prototype): 3]",
			],
			[tagged, "[Number: 4] [Kilos]"],
			[Object.setPrototypeOf(/a/g, null), "[RegExp: null prototype] /a/g"],
			[new Pattern("a", "g"), "Pattern /a/g"],
			[bare, "[Object: null prototype] { a: 1 }"],
			[bag, "[Object: null prototype] [Bag] { a: 1 }"],
			// A tag the object holds as its own enumerable key is a key, not a tag.
			[
				{ [Symbol.toStringTag]: "Own", a: 1 },
				"{ a: 1, Symbol(Symbol.toStringTag): 'Own' }",
			],
			[
				Object.setPrototypeOf(function lone() {}, null),
				"[Function (null prototype): lone]",
			],
			[tool, "[Function: sharpen] [Tool]"],
			[
				Object.setPrototypeOf(class Lone {}, null),
				"[class Lone extends [null prototype]]",
			],
			[new Date(Number.NaN), "Invalid Date"],
			// Past the depth, each is named, not opened.
			[
				{ a: { b: { c: Object.assign(new Number(1), { unit: "kg" }) } } },
				"{ a: { b: { c: [Number] } } }",
			],
			[
				{ a: { b: { c: bare } } },
				"{ a: { b: { c: [Object: null prototype] } } }",
			],
			[
				{ a: { b: { c: bag } } },
				"{ a: { b: { c: [Object: null prototype] [Bag] } } }",
			],
		];
		for (const [value, text] of written)
			expect(format("%O", [value])).toBe(text);
		expect(format("%d", [Symbol("s")])).toBe("NaN");
	});

	it("writes holes, accessors and quotes as util.inspect does", () => {
		// biome-ignore lint/suspicious/noSparseArray: the hole is what is written
		expect(format("%O", [[1, , 3]])).toBe("[ 1, <1 empty item>, 3 ]");
		expect(
			format("%O", [
				{
					set only(_value: number) {},
					get both(): number {
						return 1;
					},
					set both(_value: number) {},
				},
			]),
		).toBe("{ only: [Setter], both: [Getter/Setter] }");
		expect(
			format("%O", [[`it's "q"`, `it's "q" \`b\``, "a\\b", "\u{1F600}"]]),
		).toBe(`[ \`it's "q"\`, 'it\\'s "q" \`b\`', 'a\\\\b', '\u{1F600}' ]`);
	});

	it("writes a detached ArrayBuffer as util.inspect does", () => {
		// ArrayBuffer.prototype.transfer is ES2024, past this project's lib.
		const transfer: unknown = Reflect.get(ArrayBuffer.prototype, "transfer");
		if (typeof transfer !== "function") throw new Error("no transfer()");
		const detached = new ArrayBuffer(4);
		Reflect.apply(transfer, detached, []);
		expect(format("%O", [detached])).toBe(
			"ArrayBuffer { (detached), [byteLength]: 0 }",
		);
		expect(format("%O", [Object.assign(detached, { x: 1 })])).toBe(
			"ArrayBuffer { (detached), [byteLength]: 0, x: 1 }",
		);
	});

	it("says how much of a long buffer, typed array or string is left out", () => {
		expect(format("%O", [new ArrayBuffer(101)])).toMatch(
			/^ArrayBuffer \{ \[Uint8Contents\]: <(00 ){99}00 \.\.\. 1 more byte>, \[byteLength\]: 101 \}$/,
		);
		expect(format("%O", [new ArrayBuffer(102)])).toMatch(
			/ \.\.\. 2 more bytes>, \[byteLength\]: 102 \}$/,
		);
		expect(format("%O", [["x".repeat(10_001)]])).toMatch(
			/x'\.\.\. 1 more character \]$/,
		);
		// Past 10,000 indices, only the symbol keys are listed after the items
		// (named deviation: util.inspect lists `extra` too).
		const long = Object.assign(new Uint8Array(10_001), {
			extra: 1,
			[Symbol("s")]: 1,
		});
		expect(format("%O", [long])).toMatch(
			/^Uint8Array\(10001\) \[ (0, ){100}\.\.\. 9901 more items, Symbol\(s\): 1 \]$/,
		);
		expect(format("%O", [Object.assign(new Uint8Array(2), { extra: 1 })])).toBe(
			"Uint8Array(2) [ 0, 0, extra: 1 ]",
		);
	});
});
