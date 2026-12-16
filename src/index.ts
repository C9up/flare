/**
 * Flare: the exceptions of the ream ecosystem.
 *
 * Every package declares its errors with `createError()` and exports them as
 * an `errors` namespace, so an application can test `error.code` or
 * `error instanceof errors.E_SOMETHING`, and the HTTP exception handler can
 * read `error.status`. The shape follows `@poppinss/exception`, with one
 * difference: no Node.js import, so the same errors work in a browser and in
 * React Native.
 */

/** Options of an {@link Exception}: the standard `cause`, plus a code and a status. */
export interface ExceptionOptions extends ErrorOptions {
	code?: string;
	status?: number;
}

/** `Error.captureStackTrace` where the engine has it (V8, JavaScriptCore), else undefined. */
const captureStackTrace: unknown = Reflect.get(Error, "captureStackTrace");

/**
 * Base class of every ream error. A subclass sets its metadata once, as
 * static properties:
 *
 * ```ts
 * export class E_FILE_NOT_FOUND extends Exception {
 *   static status = 404
 *   static code = 'E_FILE_NOT_FOUND'
 *   static message = 'File not found'
 * }
 *
 * throw new E_FILE_NOT_FOUND()
 * ```
 */
export class Exception extends Error {
	/** Human-readable advice shown with the error, copied to each instance. */
	static help?: string;
	/** Machine-readable code, copied to each instance. */
	static code?: string;
	/** HTTP status the error maps to. Defaults to 500. */
	static status?: number;
	/** Message used when the constructor receives none. */
	static message?: string;

	/** Name of the class that raised the error. */
	override name: string;
	// Declared only, as upstream does: an error without a code or a help text
	// has no such property at all, rather than one holding undefined.
	/** Human-readable advice to fix the error. */
	declare help?: string;
	/** Machine-readable code: what an application branches on. */
	declare code?: string;
	/** HTTP status the error maps to. */
	status: number;

	constructor(message?: string, options?: ExceptionOptions) {
		super(message, options);
		const ErrorConstructor = new.target;
		this.name = ErrorConstructor.name;
		this.message = message || ErrorConstructor.message || "";
		this.status = options?.status || ErrorConstructor.status || 500;
		const code = options?.code || ErrorConstructor.code;
		if (code !== undefined) this.code = code;
		const help = ErrorConstructor.help;
		if (help !== undefined) this.help = help;
		if (typeof captureStackTrace === "function")
			captureStackTrace.call(Error, this, ErrorConstructor);
	}

	get [Symbol.toStringTag](): string {
		return this.constructor.name;
	}

	override toString(): string {
		if (this.code) return `${this.name} [${this.code}]: ${this.message}`;
		return `${this.name}: ${this.message}`;
	}
}

/** A function received arguments it cannot work with. */
export class InvalidArgumentsException extends Exception {
	static override code = "E_INVALID_ARGUMENTS_EXCEPTION";
	static override status = 500;
}

/** A failure at run time that no more specific error describes. */
export class RuntimeException extends Exception {
	static override code = "E_RUNTIME_EXCEPTION";
	static override status = 500;
}

/** The class {@link createError} returns. `T` lists the values of the message's placeholders. */
export interface ErrorClass<T extends unknown[]> {
	new (
		...params: [T] extends [never]
			? [args?: unknown[], options?: ErrorOptions]
			: [args: T, options?: ErrorOptions]
	): Exception;
	readonly prototype: Exception;
	code?: string;
	status?: number;
	message?: string;
	help?: string;
}

/**
 * Declares an error class in one line. The message may hold placeholders
 * (`%s`, `%d`, `%i`, `%f`, `%j`, `%o`, `%O`, `%%`), filled from the array the
 * constructor receives:
 *
 * ```ts
 * export const E_RESOURCE_NOT_FOUND = createError<[number]>(
 *   'Unable to find resource with id %d',
 *   'E_RESOURCE_NOT_FOUND',
 *   404,
 * )
 *
 * throw new E_RESOURCE_NOT_FOUND([42])
 * throw new E_RESOURCE_NOT_FOUND([42], { cause: error })
 * ```
 */
export function createError<T extends unknown[] = never>(
	message: string,
	code: string,
	status?: number,
): ErrorClass<T> {
	return class extends Exception {
		static override message = message;
		static override code = code;
		static override status = status;

		constructor(args?: unknown[], options?: ErrorOptions) {
			super(format(message, args ?? []), options);
			this.name = "Exception";
		}
	};
}

/**
 * How deep `%s`, `%O` and `%o` (and a value left over) write an object:
 * `util.inspect`'s depths for each. Deeper objects are written `[Object]`.
 */
const DEPTH = { s: 0, O: 2, o: 4 } as const;
/** Items of an array written before `... N more items`, as `util.inspect`'s `maxArrayLength`. */
const ARRAY_ITEMS = 100;
/** Characters of a string inside a value written before `... N more characters`, as `maxStringLength`. */
const STRING_CHARS = 10000;
/**
 * Characters one value may write before the rest of it is cut to `...`.
 * `util.inspect` has no such bound; flare adds it, and puts one on `%j`, so
 * that a value whose objects are shared along many paths costs a message of
 * bounded size, not one that doubles with each level.
 */
const VALUE_CHARS = 10000;

/**
 * Fills `%` placeholders the way Node.js `util.format` does, without
 * depending on Node.js. A placeholder with no value left stays as written;
 * values left over are appended, separated by spaces. Objects are written
 * as `util.inspect` writes them, within its depth and length bounds, on one
 * line; `%o` does not show the hidden properties `util.inspect` adds for it.
 *
 * It never throws: an error is being built, and a value that throws when
 * read (a `valueOf`, a `stack` getter, a proxy) must not replace it with
 * another. A value that cannot be read at all is written `[Unserializable]`.
 */
export function format(template: string, args: readonly unknown[]): string {
	let next = 0;
	const out = template.replace(/%([sdifjoOc%])/g, (match, type: string) => {
		if (type === "%") return "%";
		if (next >= args.length) return match;
		const value = args[next++];
		return attempt(() => fill(type, value), "[Unserializable]");
	});
	const rest = args
		.slice(next)
		.map((value) =>
			typeof value === "string"
				? value
				: attempt(() => inspect(value, DEPTH.O), "[Unserializable]"),
		);
	return rest.length === 0 ? out : [out, ...rest].join(" ");
}

/** What `read` returns, or `fallback` when it throws. */
function attempt<T>(read: () => T, fallback: T): T {
	try {
		return read();
	} catch {
		return fallback;
	}
}

/** One placeholder filled with its value. */
function fill(type: string, value: unknown): string {
	switch (type) {
		case "s":
			return formatString(value);
		case "d":
			return formatNumber(value, Number);
		case "i":
			return formatNumber(value, (text) => Number.parseInt(String(text), 10));
		case "f":
			return formatNumber(value, (text) => Number.parseFloat(String(text)));
		case "j":
			return safeJson(value);
		case "c":
			return "";
		case "o":
			return inspect(value, DEPTH.o);
		default:
			return inspect(value, DEPTH.O);
	}
}

function formatString(value: unknown): string {
	if (typeof value === "bigint") return `${value}n`;
	if (typeof value === "symbol") return value.toString();
	if (value instanceof Error)
		return attempt(() => String(value), undefined) ?? errorText(value);
	if (value !== null && typeof value === "object")
		return inspect(value, DEPTH.s);
	return String(value);
}

/**
 * `%d`, `%i` and `%f`: `NaN` when the value cannot be made a number, its
 * `valueOf` or `toString` throwing included. Deliberate deviation from
 * `util.format`, which lets that throw: here it would replace the error
 * being built.
 */
function formatNumber(
	value: unknown,
	toNumber: (value: unknown) => number,
): string {
	if (typeof value === "bigint") return `${value}n`;
	if (typeof value === "symbol") return "NaN";
	return attempt(() => String(toNumber(value)), "NaN");
}

/** What a value may still write, in characters. */
interface Budget {
	left: number;
}

function inspect(value: unknown, depth: number): string {
	return write(value, depth, [], { left: VALUE_CHARS });
}

/** `text`, its length taken from the budget. */
function spend(budget: Budget, text: string): string {
	budget.left -= text.length;
	return text;
}

/**
 * One value as `util.inspect` writes it. `ancestors` holds the objects from
 * the root down to this one: only one of them is a cycle.
 */
function write(
	value: unknown,
	depth: number,
	ancestors: object[],
	budget: Budget,
): string {
	if (typeof value === "string") return spend(budget, quote(value));
	if (typeof value === "function") return spend(budget, functionText(value));
	if (value === null || typeof value !== "object")
		return spend(budget, primitive(value));
	if (ancestors.includes(value)) return spend(budget, "[Circular]");
	if (value instanceof Error) return spend(budget, errorText(value));
	if (value instanceof Date) return spend(budget, dateText(value));
	const array = Array.isArray(value);
	const name = array ? "Array" : className(value);
	if (depth < 0)
		return spend(
			budget,
			name === "" ? "[Object: null prototype]" : `[${name}]`,
		);
	// The brackets and their spaces.
	budget.left -= 4;
	ancestors.push(value);
	const entries = array
		? arrayEntries(value, depth - 1, ancestors, budget)
		: objectEntries(value, depth - 1, ancestors, budget);
	ancestors.pop();
	const [open, close] = array ? ["[", "]"] : ["{", "}"];
	const body =
		entries.length === 0
			? `${open}${close}`
			: `${open} ${entries.join(", ")} ${close}`;
	if (name === "Object" || name === "Array") return body;
	return name === "" ? `[Object: null prototype] ${body}` : `${name} ${body}`;
}

function arrayEntries(
	array: readonly unknown[],
	depth: number,
	ancestors: object[],
	budget: Budget,
): string[] {
	const entries: string[] = [];
	const shown = Math.min(array.length, ARRAY_ITEMS);
	for (let index = 0; index < shown; index++) {
		if (budget.left <= 0) return [...entries, "..."];
		// The comma and space before the item.
		budget.left -= 2;
		const descriptor = Object.getOwnPropertyDescriptor(array, String(index));
		entries.push(
			descriptor === undefined
				? spend(budget, "<1 empty item>")
				: property(descriptor, depth, ancestors, budget),
		);
	}
	const more = array.length - shown;
	if (more > 0) entries.push(`... ${more} more item${more === 1 ? "" : "s"}`);
	return entries;
}

function objectEntries(
	object: object,
	depth: number,
	ancestors: object[],
	budget: Budget,
): string[] {
	const entries: string[] = [];
	for (const key of Object.keys(object)) {
		if (budget.left <= 0) return [...entries, "..."];
		const descriptor = Object.getOwnPropertyDescriptor(object, key);
		if (descriptor === undefined) continue;
		// The colon after the key, the comma before the entry.
		budget.left -= 4;
		const label = spend(
			budget,
			/^[A-Za-z_$][\w$]*$/.test(key) ? key : quote(key),
		);
		entries.push(`${label}: ${property(descriptor, depth, ancestors, budget)}`);
	}
	return entries;
}

/** A property's value; an accessor is named, not called, as `util.inspect` does. */
function property(
	descriptor: PropertyDescriptor,
	depth: number,
	ancestors: object[],
	budget: Budget,
): string {
	if ("value" in descriptor)
		return write(descriptor.value, depth, ancestors, budget);
	const kind =
		descriptor.get && descriptor.set
			? "Getter/Setter"
			: descriptor.get
				? "Getter"
				: "Setter";
	return spend(budget, `[${kind}]`);
}

function primitive(value: unknown): string {
	if (typeof value === "bigint") return `${value}n`;
	if (Object.is(value, -0)) return "-0";
	return String(value);
}

const ESCAPES: Readonly<Record<string, string>> = {
	"\n": "\\n",
	"\t": "\\t",
	"\r": "\\r",
	"\b": "\\b",
	"\f": "\\f",
	"\v": "\\v",
};

/** A string quoted as `util.inspect` quotes it, cut after `STRING_CHARS`. */
function quote(text: string): string {
	const shown = text.length > STRING_CHARS ? text.slice(0, STRING_CHARS) : text;
	const mark = !shown.includes("'")
		? "'"
		: !shown.includes('"')
			? '"'
			: !shown.includes("`")
				? "`"
				: "'";
	const escaped = shown.replace(
		// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this escapes
		/[\\'"`\x00-\x1f\x7f]/g,
		(char) => {
			if (char === mark || char === "\\") return `\\${char}`;
			if (char === "'" || char === '"' || char === "`") return char;
			return (
				ESCAPES[char] ??
				`\\x${char.charCodeAt(0).toString(16).padStart(2, "0")}`
			);
		},
	);
	const more = text.length - shown.length;
	return more > 0
		? `${mark}${escaped}${mark}... ${more} more character${more === 1 ? "" : "s"}`
		: `${mark}${escaped}${mark}`;
}

function functionText(value: { readonly name: string }): string {
	const name: unknown = attempt(() => value.name, "");
	return `[Function: ${typeof name === "string" && name !== "" ? name : "(anonymous)"}]`;
}

/** An error's stack, or `[name: message]` when it has none that can be read. */
function errorText(error: Error): string {
	const stack: unknown = attempt(() => error.stack, undefined);
	if (typeof stack === "string") return stack;
	const name = attempt(() => String(error.name), "Error");
	const message = attempt(() => String(error.message), "");
	return `[${name}: ${message}]`;
}

function dateText(date: Date): string {
	return Number.isNaN(date.getTime()) ? "Invalid Date" : date.toISOString();
}

/**
 * The name of the class that made an object, read from its prototype's own
 * `constructor` (no getter called): `Object` for a plain object, `""` for a
 * null prototype.
 */
function className(value: object): string {
	const prototype: object | null = Object.getPrototypeOf(value);
	if (prototype === null) return "";
	const made: unknown = Object.getOwnPropertyDescriptor(
		prototype,
		"constructor",
	)?.value;
	if (typeof made !== "function") return "Object";
	const name: unknown = attempt(() => made.name, "");
	return typeof name === "string" && name !== "" ? name : "Object";
}

/**
 * `JSON.stringify`, as `%j` is in `util.format`, but with no throw: a cycle
 * is written `[Circular]`, a BigInt `5n`, and once `VALUE_CHARS` are
 * written the rest of each open object or array is cut to one `"..."`.
 */
function safeJson(value: unknown): string {
	// The objects from the root down to the one being written. Only one of
	// them is a cycle: an object met again on a sibling branch is written
	// again, as `JSON.stringify` and `node:util.format` do.
	const ancestors: object[] = [];
	// The objects and arrays already cut: the rest of their entries is dropped.
	const cut: unknown[] = [];
	let left = VALUE_CHARS;
	const spendJson = (text: string): string => {
		left -= text.length + 2;
		return text;
	};
	try {
		const json = JSON.stringify(
			value,
			function (this: unknown, key, inner: unknown) {
				if (left <= 0) {
					if (cut.includes(this)) return undefined;
					cut.push(this);
					return "...";
				}
				// What the entry writes, near enough: its key quoted, a colon
				// and a comma, then its value.
				left -= key.length + 4;
				if (typeof inner === "bigint") return spendJson(`${inner}n`);
				if (typeof inner === "string") return spendJson(inner);
				if (inner === null || typeof inner !== "object") {
					left -= String(inner).length;
					return inner;
				}
				left -= 2;
				// `this` holds `inner`: whatever was entered after it is done.
				while (ancestors.length > 0 && ancestors.at(-1) !== this)
					ancestors.pop();
				if (ancestors.includes(inner)) return "[Circular]";
				ancestors.push(inner);
				return inner;
			},
		);
		return json ?? String(value);
	} catch {
		return "[Unserializable]";
	}
}
