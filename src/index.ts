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

/**
 * `%s`: a string, a number or a symbol as `String` writes it, an object as
 * `util.inspect` writes it at depth 0, unless the object brings its own
 * `toString` or `Symbol.toPrimitive`: that one is called, as `util.format`
 * does. When it throws, the object is written as an object.
 */
function formatString(value: unknown): string {
	if (typeof value === "bigint" || typeof value === "number")
		return primitive(value);
	if (typeof value === "symbol") return value.toString();
	if (value === null || typeof value !== "object") return String(value);
	if (hasBuiltInToString(value)) return inspect(value, DEPTH.s);
	return attempt(() => String(value), undefined) ?? inspect(value, DEPTH.s);
}

/**
 * Whether the nearest `toString` or `Symbol.toPrimitive` up an object's
 * prototypes is the engine's own (or there is none), as `util.format`
 * checks. Read through descriptors: no getter is called.
 */
function hasBuiltInToString(value: object): boolean {
	let holder: object | null = value;
	while (
		holder !== null &&
		!hasOwn(holder, "toString") &&
		!hasOwn(holder, Symbol.toPrimitive)
	)
		holder = Object.getPrototypeOf(holder);
	if (holder === null) return true;
	if (holder === value) return false;
	const made: unknown = Object.getOwnPropertyDescriptor(
		holder,
		"constructor",
	)?.value;
	return typeof made === "function" && isNative(made);
}

const FUNCTION_SOURCE = Function.prototype.toString;

/**
 * Whether a constructor is one of the engine's own. `util.format` checks the
 * name against the globals it saw at startup; the source text, which every
 * engine writes `[native code]` for its own functions, also holds for an
 * object from another realm.
 */
function isNative(made: object): boolean {
	const source: unknown = attempt(
		() => Reflect.apply(FUNCTION_SOURCE, made, []),
		"",
	);
	return (
		typeof source === "string" && /\{\s*\[native code\]\s*\}$/.test(source)
	);
}

/** Whether `object` holds `key` itself. Not `Object.hasOwn`, which older engines lack. */
function hasOwn(object: object, key: PropertyKey): boolean {
	return Object.getOwnPropertyDescriptor(object, key) !== undefined;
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
	if (value instanceof Date) return spend(budget, dateText(value));
	const name = className(value);
	const tag = tagOf(value);
	if (value instanceof Error)
		return writeError(value, name, tag, depth, ancestors, budget);
	const array = Array.isArray(value);
	const mapSize = array ? undefined : sizeOf(value, MAP_SIZE);
	const setSize =
		array || mapSize !== undefined ? undefined : sizeOf(value, SET_SIZE);
	const kind = array
		? "Array"
		: mapSize !== undefined
			? "Map"
			: setSize !== undefined
				? "Set"
				: "Object";
	const size = array ? value.length : (mapSize ?? setSize ?? 0);
	const keys = ownKeys(value, array);
	const prefix =
		(kind === "Object" || kind === "Array") && name === kind && tag === ""
			? ""
			: prefixOf(name, tag, kind, kind === "Object" ? "" : `(${size})`);
	const [open, close] = array ? ["[", "]"] : ["{", "}"];
	// An empty object is written whole, however deep.
	if (size === 0 && keys.length === 0)
		return spend(budget, `${prefix}${open}${close}`);
	if (depth < 0) return spend(budget, beyondDepth(name, tag, kind));
	// The prefix, the brackets and their spaces.
	budget.left -= prefix.length + 4;
	ancestors.push(value);
	const entries: string[] = [];
	if (array) arrayEntries(value, entries, depth - 1, ancestors, budget);
	else if (mapSize !== undefined)
		collectionEntries(value, MAP_ENTRIES, mapSize, entries, {
			depth: depth - 1,
			ancestors,
			budget,
		});
	else if (setSize !== undefined)
		collectionEntries(value, SET_VALUES, setSize, entries, {
			depth: depth - 1,
			ancestors,
			budget,
		});
	propertyEntries(value, keys, entries, depth - 1, ancestors, budget);
	ancestors.pop();
	return entries.length === 0
		? `${prefix}${open}${close}`
		: `${prefix}${open} ${entries.join(", ")} ${close}`;
}

/** What `util.inspect` writes for an object it does not go into: `[Map]`. */
function beyondDepth(name: string, tag: string, kind: string): string {
	const label = prefixOf(name, tag, kind).slice(0, -1);
	return name === "" ? label : `[${label}]`;
}

/**
 * What `util.inspect` writes before an object's brackets: its class, its
 * size, and its `Symbol.toStringTag` when the class name does not already
 * say it (`M(1) [Map]`). `name` is `""` for a null prototype.
 */
function prefixOf(name: string, tag: string, kind: string, size = ""): string {
	if (name === "")
		return tag !== "" && tag !== kind
			? `[${kind}${size}: null prototype] [${tag}] `
			: `[${kind}${size}: null prototype] `;
	if (tag === "") return `${name}${size} `;
	const position = name.indexOf(tag);
	const end = position + tag.length;
	const named =
		position !== -1 &&
		(end === name.length ||
			name.charAt(end) !== name.charAt(end).toLowerCase());
	return named ? `${name}${size} ` : `${name}${size} [${tag}] `;
}

/**
 * The object's `Symbol.toStringTag` when it is a string that is not an own
 * enumerable property, as `util.inspect` reads it. NAMED DEVIATION: a tag
 * held by a getter is left out, where `util.inspect` calls it; flare calls
 * no accessor.
 */
function tagOf(value: object): string {
	let holder: object | null = value;
	while (holder !== null) {
		const descriptor = Object.getOwnPropertyDescriptor(
			holder,
			Symbol.toStringTag,
		);
		if (descriptor !== undefined) {
			if (holder === value && descriptor.enumerable) return "";
			const tag: unknown = descriptor.value;
			return typeof tag === "string" ? tag : "";
		}
		holder = Object.getPrototypeOf(holder);
	}
	return "";
}

const MAP_SIZE = Object.getOwnPropertyDescriptor(Map.prototype, "size")?.get;
const SET_SIZE = Object.getOwnPropertyDescriptor(Set.prototype, "size")?.get;
const MAP_ENTRIES = Map.prototype.entries;
const SET_VALUES = Set.prototype.values;

/**
 * The size of a Map or a Set, read through the engine's own getter, which
 * throws for anything else: `undefined` when `value` is not one. Unlike
 * `instanceof`, this holds for a Map from another realm and is not fooled
 * by an object whose prototype is `Map.prototype`.
 */
function sizeOf(
	value: object,
	getter: (() => unknown) | undefined,
): number | undefined {
	if (getter === undefined) return undefined;
	const size: unknown = attempt(() => Reflect.apply(getter, value, []), "");
	return typeof size === "number" ? size : undefined;
}

/** Where the entries of an object are written: how deep, inside what, from what budget. */
interface Place {
	depth: number;
	ancestors: object[];
	budget: Budget;
}

/**
 * A Map's `key => value` pairs or a Set's values, read through the engine's
 * own iterator, the first `ARRAY_ITEMS` of them.
 */
function collectionEntries(
	collection: object,
	iterate: () => Iterator<unknown>,
	size: number,
	entries: string[],
	{ depth, ancestors, budget }: Place,
): void {
	const shown = Math.min(size, ARRAY_ITEMS);
	const iterator: Iterator<unknown> = Reflect.apply(iterate, collection, []);
	for (let index = 0; index < shown; index++) {
		if (spent(entries, budget)) return;
		const next = iterator.next();
		if (next.done) break;
		// The comma and space before the entry.
		budget.left -= 2;
		const item: unknown = next.value;
		if (iterate === MAP_ENTRIES && Array.isArray(item)) {
			const key = write(item[0], depth, ancestors, budget);
			budget.left -= 4;
			entries.push(`${key} => ${write(item[1], depth, ancestors, budget)}`);
		} else entries.push(write(item, depth, ancestors, budget));
	}
	moreItems(entries, size - shown);
}

/** Whether the budget is spent; the first time, the entries end with `...`. */
function spent(entries: string[], budget: Budget): boolean {
	if (budget.left > 0) return false;
	if (entries.at(-1) !== "...") entries.push("...");
	return true;
}

function moreItems(entries: string[], more: number): void {
	if (more > 0) entries.push(`... ${more} more item${more === 1 ? "" : "s"}`);
}

/**
 * An error as `util.inspect` writes it: its stack, then its own enumerable
 * properties and its `cause` and `errors` in braces. The stack is written
 * as the engine wrote it. NAMED DEVIATIONS: its lines are not indented to
 * the error's depth (the rest is on one line), and the frames it shares
 * with its cause are not folded into `... N lines matching cause stack
 * trace ...`.
 */
function writeError(
	error: Error,
	name: string,
	tag: string,
	depth: number,
	ancestors: object[],
	budget: Budget,
): string {
	const keys = ownKeys(error, false);
	const base = spend(budget, errorText(error, name, tag, keys));
	if (keys.length === 0) return base;
	if (depth < 0) return spend(budget, beyondDepth(name, tag, "Error"));
	// The braces and their spaces.
	budget.left -= 4;
	ancestors.push(error);
	const entries: string[] = [];
	propertyEntries(error, keys, entries, depth - 1, ancestors, budget);
	ancestors.pop();
	return entries.length === 0 ? base : `${base} { ${entries.join(", ")} }`;
}

/** What `attempt` returns when a read threw. */
const THREW = Symbol("threw");

/**
 * An error's stack, or `[Name: message]` when it has none that can be read,
 * with its class named as `util.inspect` names it (`MyError [Error]: ...`).
 * `keys` loses the properties the stack already shows and gains `cause`
 * and `errors`, as in `util.inspect`.
 */
function errorText(
	error: Error,
	made: string,
	tag: string,
	keys: (string | symbol)[],
): string {
	const read: unknown = attempt(() => error.stack, undefined);
	const stack = typeof read === "string" && read !== "" ? read : summary(error);
	const message: unknown = attempt<unknown>(() => error.message, THREW);
	const name: unknown = attempt<unknown>(() => error.name, THREW);
	removeKey(keys, "stack");
	if (
		message !== THREW &&
		(typeof message !== "string" || stack.includes(message))
	)
		removeKey(keys, "message");
	if (name !== THREW && (typeof name !== "string" || stack.includes(name)))
		removeKey(keys, "name");
	if (hasOwn(error, "cause") && !keys.includes("cause")) keys.push("cause");
	const errors: unknown = Object.getOwnPropertyDescriptor(
		error,
		"errors",
	)?.value;
	if (Array.isArray(errors) && !keys.includes("errors")) keys.push("errors");
	// Unlike util.inspect, which adds the class to it, a name that is not a
	// string leaves the stack as the engine wrote it.
	const improved =
		typeof name === "string" || name === THREW || name == null
			? improveStack(
					stack,
					made,
					typeof name === "string" ? name : "Error",
					tag,
				)
			: stack;
	const found =
		typeof message === "string" && message !== ""
			? improved.indexOf(message)
			: -1;
	const after =
		found > 0 && typeof message === "string" ? found + message.length : 0;
	return improved.includes("\n    at", after) ? improved : `[${improved}]`;
}

/** `Error.prototype.toString`'s text, or `Error` when it throws. */
function summary(error: Error): string {
	const text: unknown = attempt(
		() => Reflect.apply(ERROR_TO_STRING, error, []),
		undefined,
	);
	return typeof text === "string" ? text : "Error";
}

const ERROR_TO_STRING = Error.prototype.toString;

/**
 * The stack's first word made the class name when they differ, as
 * `util.inspect` does for an error whose stack looks ordinary: a class
 * `MyError` that kept the name `Error` reads `MyError [Error]: ...`.
 */
function improveStack(
	stack: string,
	made: string,
	name: string,
	tag: string,
): string {
	let length = name.length;
	const ordinary =
		name.endsWith("Error") &&
		stack.startsWith(name) &&
		(stack.length === length ||
			stack.charAt(length) === ":" ||
			stack.charAt(length) === "\n");
	if (made !== "" && !ordinary) return stack;
	let fallback = "Error";
	if (made === "") {
		const start =
			/^([A-Z][a-z_ A-Z0-9[\]()-]+)(?::|\n {4}at)/.exec(stack) ??
			/^([a-z_A-Z0-9-]*Error)$/.exec(stack);
		const word = start?.[1] ?? "";
		length = word.length;
		if (word !== "") fallback = word;
	}
	const prefix = prefixOf(made, tag, fallback).slice(0, -1);
	if (name === prefix) return stack;
	if (prefix.includes(name))
		return length === 0
			? `${prefix}: ${stack}`
			: `${prefix}${stack.slice(length)}`;
	return `${prefix} [${name}]${stack.slice(length)}`;
}

function removeKey(keys: (string | symbol)[], key: string): void {
	const index = keys.indexOf(key);
	if (index !== -1) keys.splice(index, 1);
}

/**
 * An object's own enumerable keys, its symbols after its strings, as
 * `util.inspect` lists them. NAMED DEVIATION: an array lists only its
 * symbols, not the string keys it may hold besides its items, which only a
 * walk over every index would find.
 */
function ownKeys(object: object, array: boolean): (string | symbol)[] {
	const keys: (string | symbol)[] = array ? [] : Object.keys(object);
	for (const symbol of Object.getOwnPropertySymbols(object))
		if (Object.prototype.propertyIsEnumerable.call(object, symbol))
			keys.push(symbol);
	return keys;
}

function arrayEntries(
	array: readonly unknown[],
	entries: string[],
	depth: number,
	ancestors: object[],
	budget: Budget,
): void {
	const shown = Math.min(array.length, ARRAY_ITEMS);
	for (let index = 0; index < shown; index++) {
		if (spent(entries, budget)) return;
		// The comma and space before the item.
		budget.left -= 2;
		const descriptor = Object.getOwnPropertyDescriptor(array, String(index));
		entries.push(
			descriptor === undefined
				? spend(budget, "<1 empty item>")
				: property(descriptor, depth, ancestors, budget),
		);
	}
	moreItems(entries, array.length - shown);
}

/** `key: value` entries; a key that is not enumerable (`cause`) is written `[cause]`. */
function propertyEntries(
	object: object,
	keys: readonly (string | symbol)[],
	entries: string[],
	depth: number,
	ancestors: object[],
	budget: Budget,
): void {
	for (const key of keys) {
		if (spent(entries, budget)) return;
		const descriptor = Object.getOwnPropertyDescriptor(object, key);
		if (descriptor === undefined) continue;
		// The colon after the key, the comma before the entry.
		budget.left -= 4;
		const label = spend(budget, keyText(key));
		entries.push(
			`${descriptor.enumerable ? label : `[${label}]`}: ${property(descriptor, depth, ancestors, budget)}`,
		);
	}
}

/** A property key as `util.inspect` writes it: bare, quoted, or `Symbol(...)`. */
function keyText(key: string | symbol): string {
	if (typeof key === "symbol") return escapeText(String(key), true);
	if (key === "__proto__") return "['__proto__']";
	return /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(key) ? key : quote(key);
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
};

/** A string quoted as `util.inspect` quotes it, cut after `STRING_CHARS`. */
function quote(text: string): string {
	const shown = text.length > STRING_CHARS ? text.slice(0, STRING_CHARS) : text;
	const mark = !shown.includes("'")
		? "'"
		: !shown.includes('"')
			? '"'
			: !shown.includes("`") && !shown.includes("${")
				? "`"
				: "'";
	const escaped = escapeText(shown, mark === "'");
	const more = text.length - shown.length;
	return more > 0
		? `${mark}${escaped}${mark}... ${more} more character${more === 1 ? "" : "s"}`
		: `${mark}${escaped}${mark}`;
}

/**
 * Control characters, lone surrogates, the backslash and, when `single`,
 * the single quote escaped as `util.inspect` escapes them.
 */
function escapeText(text: string, single: boolean): string {
	return text.replace(
		// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this escapes
		/[\ud800-\udbff][\udc00-\udfff]|[\x00-\x1f'\\\x7f-\x9f\ud800-\udfff]/g,
		(char) => {
			if (char.length === 2) return char;
			if (char === "'") return single ? "\\'" : char;
			if (char === "\\") return "\\\\";
			const code = char.charCodeAt(0);
			if (code >= 0xd800) return `\\u${code.toString(16)}`;
			return (
				ESCAPES[char] ??
				`\\x${code.toString(16).toUpperCase().padStart(2, "0")}`
			);
		},
	);
}

function functionText(value: { readonly name: string }): string {
	const name: unknown = attempt(() => value.name, "");
	return `[Function: ${typeof name === "string" && name !== "" ? name : "(anonymous)"}]`;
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
