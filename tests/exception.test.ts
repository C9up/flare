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
		expect(format("x", [Nameless])).toBe("x [Function: (anonymous)]");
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
		expect(format("%O", [["x".repeat(10_005)]])).toMatch(
			/x'\.\.\. 5 more characters \]$/,
		);
	});
});
