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
 * object from another realm. NAMED DEVIATION: `%TypedArray%`, whose
 * `toString` the typed arrays inherit, is not a global, so `util.format`
 * writes a typed array under `%s` with that `toString`, unbounded; flare
 * keeps its bounds and writes it as `util.inspect` does.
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
	if (
		value === null ||
		(typeof value !== "object" && typeof value !== "function")
	)
		return spend(budget, primitive(value));
	if (ancestors.includes(value)) return spend(budget, "[Circular]");
	if (value instanceof Date) return spend(budget, dateText(value));
	const name = className(value);
	const tag = tagOf(value);
	const place: Place = { depth, ancestors, budget };
	if (typeof value === "function")
		return withProperties(
			value,
			functionBase(value, name, tag),
			ownKeys(value, false),
			beyondDepth(name, tag, "Function"),
			place,
		);
	if (value instanceof Error)
		return writeError(value, name, tag, depth, ancestors, budget);
	// util.inspect writes an object whose class is Object as a plain object
	// before it asks what else it is; so does flare, which also spares a plain
	// object the checks below.
	const shape =
		builtInShape(value) ?? (name === "Object" ? undefined : leading(value));
	if (shape !== undefined && "base" in shape)
		return withProperties(
			value,
			shape.base(name, tag),
			shape.keys,
			shape.beyond ? beyondDepth(name, tag, shape.kind) : shape.base(name, tag),
			place,
		);
	const { kind, size, keys, items } = shape ?? {
		kind: "Object",
		size: undefined,
		keys: ownKeys(value, false),
		items: undefined,
	};
	const prefix =
		(kind === "Object" || kind === "Array") && name === kind && tag === ""
			? ""
			: prefixOf(name, tag, kind, size === undefined ? "" : `(${size})`);
	const [open, close] = shape?.square ? ["[", "]"] : ["{", "}"];
	// An empty object is written whole, however deep.
	if (keys.length === 0 && (shape === undefined || shape.size === 0))
		return spend(budget, `${prefix}${open}${close}`);
	if (depth < 0) return spend(budget, beyondDepth(name, tag, kind));
	// The prefix, the brackets and their spaces.
	budget.left -= prefix.length + 4;
	ancestors.push(value);
	const entries: string[] = [];
	const inner: Place = { depth: depth - 1, ancestors, budget };
	if (items !== undefined) items(entries, inner);
	propertyEntries(value, keys, entries, depth - 1, ancestors, budget);
	ancestors.pop();
	return entries.length === 0
		? `${prefix}${open}${close}`
		: `${prefix}${open} ${entries.join(", ")} ${close}`;
}

/**
 * What an object is when it holds entries of its own, as util.inspect sees
 * it: the class it is named by when its prototype says nothing (`Map`,
 * `Uint8Array`), the size written after that name, whether its entries are
 * in square brackets, its keys, and what writes its entries.
 */
interface Shape {
	kind: string;
	size: number | undefined;
	square: boolean;
	keys: (string | symbol)[];
	items: ((entries: string[], place: Place) => void) | undefined;
}

/**
 * What util.inspect writes before an object's properties instead of
 * entries: `/a+/g`, `[Number: 3]`. Its properties follow in braces. When
 * `beyond` is false, the base is all that is written past the depth (a
 * RegExp), else the object is named as any other (`[Number]`).
 */
interface Based {
	kind: string;
	base: (name: string, tag: string) => string;
	keys: (string | symbol)[];
	beyond: boolean;
}

/**
 * The arrays, Maps, Sets and typed arrays, which util.inspect recognises
 * whatever their class is named.
 */
function builtInShape(value: object): Shape | undefined {
	if (Array.isArray(value))
		return {
			kind: "Array",
			size: value.length,
			square: true,
			keys: ownKeys(value, true),
			items: (entries, { depth, ancestors, budget }) =>
				arrayEntries(value, entries, depth, ancestors, budget),
		};
	const mapSize = sizeOf(value, MAP_SIZE);
	if (mapSize !== undefined)
		return {
			kind: "Map",
			size: mapSize,
			square: false,
			keys: ownKeys(value, false),
			items: (entries, place) =>
				collectionEntries(value, MAP_ENTRIES, mapSize, entries, place),
		};
	const setSize = sizeOf(value, SET_SIZE);
	if (setSize !== undefined)
		return {
			kind: "Set",
			size: setSize,
			square: false,
			keys: ownKeys(value, false),
			items: (entries, place) =>
				collectionEntries(value, SET_VALUES, setSize, entries, place),
		};
	const typed = typedArrayName(value);
	if (typed === undefined) return undefined;
	const length: unknown =
		TYPED_LENGTH === undefined
			? 0
			: attempt(() => Reflect.apply(TYPED_LENGTH, value, []), 0);
	const size = typeof length === "number" ? length : 0;
	return {
		kind: typed,
		size,
		square: true,
		keys: keysAfter(value, size),
		items: (entries, { budget }) => typedEntries(value, size, entries, budget),
	};
}

/**
 * The objects util.inspect writes with a base or with entries it makes up:
 * RegExps, ArrayBuffers, promises, weak collections and boxed primitives,
 * told apart by the engine's own methods, which throw for anything else.
 * NAMED DEVIATIONS: a DataView, a SharedArrayBuffer, an arguments object,
 * a Map or Set iterator and a module namespace are written as plain
 * objects.
 */
function leading(value: object): Shape | Based | undefined {
	const source = regExpSource(value);
	if (source !== undefined)
		return {
			kind: "RegExp",
			base: (name, tag) => regExpText(value, source, name, tag),
			keys: ownKeys(value, false),
			beyond: false,
		};
	const bytes = byteLengthOf(value);
	if (bytes !== undefined)
		return {
			kind: "ArrayBuffer",
			size: undefined,
			square: false,
			keys: ownKeys(value, false),
			items: (entries, { budget }) => {
				entries.push(
					spend(budget, contentsEntry(value, bytes)),
					spend(budget, `[byteLength]: ${primitive(bytes)}`),
				);
			},
		};
	if (value instanceof Promise)
		return {
			kind: "Promise",
			size: undefined,
			square: false,
			keys: ownKeys(value, false),
			// NAMED DEVIATION: util.inspect asks the engine for the state of the
			// promise (`<pending>`, its value, `<rejected> reason`); JavaScript
			// cannot read it without waiting, so flare says it does not know.
			items: (entries, { budget }) => {
				entries.push(spend(budget, "<unknown>"));
			},
		};
	const weak = weakKind(value);
	if (weak !== undefined)
		return {
			kind: weak,
			size: undefined,
			square: false,
			keys: ownKeys(value, false),
			// What util.inspect writes too, unless showHidden (`%o`) asks it to
			// read the entries through the engine, which flare cannot.
			items: (entries, { budget }) => {
				entries.push(spend(budget, "<items unknown>"));
			},
		};
	const box = boxed(value);
	if (box === undefined) return undefined;
	return {
		kind: box.type,
		base: (name, tag) => boxedText(box, name, tag),
		keys:
			box.type === "String" && typeof box.inner === "string"
				? keysAfter(value, box.inner.length)
				: ownKeys(value, false),
		beyond: true,
	};
}

const BYTE_LENGTH = Object.getOwnPropertyDescriptor(
	ArrayBuffer.prototype,
	"byteLength",
)?.get;

/**
 * An ArrayBuffer's length, read through the engine's own getter, which
 * throws for anything else: `undefined` when `value` is not one.
 */
function byteLengthOf(value: object): number | undefined {
	return sizeOf(value, BYTE_LENGTH);
}

/**
 * A buffer's contents entry as util.inspect writes it: its first
 * `ARRAY_ITEMS` bytes in hex (`[Uint8Contents]: <00 ff ... 3 more bytes>`),
 * or `(detached)` in place of the whole entry when they cannot be read.
 */
function contentsEntry(buffer: object, length: number): string {
	const view: unknown = attempt(
		() => Reflect.construct(Uint8Array, [buffer]),
		undefined,
	);
	if (!(view instanceof Uint8Array)) return "(detached)";
	const shown = Math.min(length, ARRAY_ITEMS);
	const hex: string[] = [];
	for (let index = 0; index < shown; index++)
		hex.push((view[index] ?? 0).toString(16).padStart(2, "0"));
	const more = length - shown;
	const text =
		more > 0
			? `${hex.join(" ")} ... ${more} more byte${more === 1 ? "" : "s"}`
			: hex.join(" ");
	return `[Uint8Contents]: <${text}>`;
}

const WEAK_MAP_HAS = WeakMap.prototype.has;
const WEAK_SET_HAS = WeakSet.prototype.has;

/**
 * `WeakMap` or `WeakSet` when `value` is one, asked through the engine's
 * own `has`, which throws for anything else and changes nothing.
 */
function weakKind(value: object): string | undefined {
	if (
		attempt<unknown>(
			() => Reflect.apply(WEAK_MAP_HAS, value, [value]),
			THREW,
		) !== THREW
	)
		return "WeakMap";
	if (
		attempt<unknown>(
			() => Reflect.apply(WEAK_SET_HAS, value, [value]),
			THREW,
		) !== THREW
	)
		return "WeakSet";
	return undefined;
}

/** A boxed primitive: its type and the primitive it holds. */
interface Box {
	type: string;
	inner: unknown;
}

/**
 * The `valueOf` of each primitive's prototype, which throws for anything
 * but its own boxed primitive. BigInt is missing from older engines.
 */
const UNBOX: readonly (readonly [string, (() => unknown) | undefined])[] = [
	["Number", Number.prototype.valueOf],
	["String", String.prototype.valueOf],
	["Boolean", Boolean.prototype.valueOf],
	[
		"BigInt",
		typeof BigInt === "function" ? BigInt.prototype.valueOf : undefined,
	],
	["Symbol", Symbol.prototype.valueOf],
];

/** The primitive `value` boxes (`new Number(3)`), or `undefined` when it boxes none. */
function boxed(value: object): Box | undefined {
	for (const [type, unbox] of UNBOX) {
		if (unbox === undefined) continue;
		const inner: unknown = attempt<unknown>(
			() => Reflect.apply(unbox, value, []),
			THREW,
		);
		if (inner !== THREW) return { type, inner };
	}
	return undefined;
}

/** `[Number: 3]`, `[String (MyString): 'a']`, as util.inspect writes a boxed primitive. */
function boxedText({ type, inner }: Box, name: string, tag: string): string {
	const made =
		type === name ? "" : name === "" ? " (null prototype)" : ` (${name})`;
	const shown = typeof inner === "string" ? quote(inner) : primitive(inner);
	const tagged = tag !== "" && tag !== name ? ` [${tag}]` : "";
	return `[${type}${made}: ${shown}]${tagged}`;
}

/**
 * `base`, then the object's properties in braces, as util.inspect writes a
 * function, a RegExp, a boxed primitive or an error; past the depth,
 * `beyond`.
 */
function withProperties(
	object: object,
	base: string,
	keys: readonly (string | symbol)[],
	beyond: string,
	{ depth, ancestors, budget }: Place,
): string {
	spend(budget, base);
	if (keys.length === 0) return base;
	if (depth < 0) return spend(budget, beyond);
	// The braces and their spaces.
	budget.left -= 4;
	ancestors.push(object);
	const entries: string[] = [];
	propertyEntries(object, keys, entries, depth - 1, ancestors, budget);
	ancestors.pop();
	return entries.length === 0 ? base : `${base} { ${entries.join(", ")} }`;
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
 * no accessor but the engine's own one of typed arrays.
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
			const tag: unknown =
				descriptor.get !== undefined && descriptor.get === TYPED_TAG
					? typedArrayName(value)
					: descriptor.value;
			return typeof tag === "string" ? tag : "";
		}
		holder = Object.getPrototypeOf(holder);
	}
	return "";
}

/** `%TypedArray%.prototype`, which every typed array class inherits. */
const TYPED_PROTOTYPE: object | null = Object.getPrototypeOf(
	Uint8Array.prototype,
);
const TYPED_TAG =
	TYPED_PROTOTYPE === null
		? undefined
		: Object.getOwnPropertyDescriptor(TYPED_PROTOTYPE, Symbol.toStringTag)?.get;
const TYPED_LENGTH =
	TYPED_PROTOTYPE === null
		? undefined
		: Object.getOwnPropertyDescriptor(TYPED_PROTOTYPE, "length")?.get;

/**
 * The class of a typed array (`Uint8Array`), read through the engine's own
 * tag getter, which answers `undefined` for anything else, a proxy included.
 */
function typedArrayName(value: object): string | undefined {
	if (TYPED_TAG === undefined) return undefined;
	const name: unknown = attempt(
		() => Reflect.apply(TYPED_TAG, value, []),
		undefined,
	);
	return typeof name === "string" ? name : undefined;
}

/** The items of a typed array, numbers or BigInts, the first `ARRAY_ITEMS` of them. */
function typedEntries(
	array: object,
	length: number,
	entries: string[],
	budget: Budget,
): void {
	const shown = Math.min(length, ARRAY_ITEMS);
	for (let index = 0; index < shown; index++) {
		if (spent(entries, budget)) return;
		// The comma and space before the item.
		budget.left -= 2;
		entries.push(spend(budget, primitive(Reflect.get(array, index))));
	}
	moreItems(entries, length - shown);
}

/**
 * How many indices flare walks past to find the other keys of a typed
 * array or a boxed string, which list every index first.
 */
const INDEX_WALK = 10000;

/**
 * The own enumerable keys of an object after its `count` indices, as
 * util.inspect lists them for a typed array or a boxed string. NAMED
 * DEVIATION: past `INDEX_WALK` indices, only its symbols, as for an array.
 */
function keysAfter(object: object, count: number): (string | symbol)[] {
	if (count > INDEX_WALK) return ownKeys(object, true);
	const keys = ownKeys(object, false);
	keys.splice(0, count);
	return keys;
}

const REGEXP_SOURCE = Object.getOwnPropertyDescriptor(
	RegExp.prototype,
	"source",
)?.get;
const REGEXP_TO_STRING = RegExp.prototype.toString;

/**
 * A RegExp's source, read through the engine's own getter, which throws
 * for anything else and answers `(?:)` for `RegExp.prototype`, which is
 * not one.
 */
function regExpSource(value: object): string | undefined {
	if (REGEXP_SOURCE === undefined || value === RegExp.prototype)
		return undefined;
	const source: unknown = attempt(
		() => Reflect.apply(REGEXP_SOURCE, value, []),
		undefined,
	);
	return typeof source === "string" ? source : undefined;
}

/**
 * `/a+/g`, preceded by the class when it is not RegExp (`MyRe /a+/g`), as
 * util.inspect writes it from `RegExp.prototype.toString`; `/source/` when
 * that throws.
 */
function regExpText(
	value: object,
	source: string,
	name: string,
	tag: string,
): string {
	const text: unknown = attempt(
		() =>
			Reflect.apply(
				REGEXP_TO_STRING,
				// Without a prototype, its flags can only be read from a copy.
				name === "" ? Reflect.construct(RegExp, [value]) : value,
				[],
			),
		`/${source}/`,
	);
	const prefix = prefixOf(name, tag, "RegExp");
	const written = cut(String(text));
	return prefix === "RegExp " ? written : `${prefix}${written}`;
}

/**
 * A text cut after `STRING_CHARS`, as a string is. NAMED DEVIATION:
 * `util.inspect` writes a regular expression whole, whatever its length.
 */
function cut(text: string): string {
	const more = text.length - STRING_CHARS;
	return more > 0
		? `${text.slice(0, STRING_CHARS)}... ${more} more character${more > 1 ? "s" : ""}`
		: text;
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
	return withProperties(
		error,
		errorText(error, name, tag, keys),
		keys,
		beyondDepth(name, tag, "Error"),
		{ depth, ancestors, budget },
	);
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

/**
 * A function as util.inspect writes it: `[Function: f]`, `[Function
 * (anonymous)]`, `[AsyncFunction: f]`, `[class A extends B]`. NAMED
 * DEVIATIONS: a class is told from its source text, as util.inspect does;
 * an engine that keeps no source (Hermes) makes it `[Function: A]`. Async
 * and generator functions are told by their class's name, where
 * util.inspect asks the engine.
 */
function functionBase(fn: object, made: string, tag: string): string {
	const source: unknown = attempt(
		() => Reflect.apply(FUNCTION_SOURCE, fn, []),
		"",
	);
	if (typeof source === "string" && isClassSource(source))
		return classBase(fn, made, tag);
	const type = FUNCTION_TYPES.includes(made) ? made : "Function";
	const name: unknown = attempt<unknown>(() => Reflect.get(fn, "name"), "");
	const nameText =
		name === ""
			? " (anonymous)"
			: `: ${typeof name === "string" ? name : write(name, 0, [], { left: STRING_CHARS })}`;
	const nameless = made === "" ? " (null prototype)" : "";
	const other = made !== type && made !== "" ? ` ${made}` : "";
	const tagged = tag !== "" && made !== tag ? ` [${tag}]` : "";
	return `[${type}${nameless}${nameText}]${other}${tagged}`;
}

/** The classes util.inspect names a function after. */
const FUNCTION_TYPES: readonly string[] = [
	"Function",
	"AsyncFunction",
	"GeneratorFunction",
	"AsyncGeneratorFunction",
];

/** util.inspect's test of a function's source for a class, with its regular expressions. */
function isClassSource(source: string): boolean {
	if (!source.startsWith("class") || !source.endsWith("}")) return false;
	const slice = source.slice(5, -1);
	const bracket = slice.indexOf("{");
	if (bracket === -1) return false;
	if (!slice.slice(0, bracket).includes("(")) return true;
	// util.inspect replaces each comment with the text "undefined".
	return (
		/^(\s+[^(]*?)\s*{/.exec(
			slice.replace(/(\/\/.*?\n)|(\/\*(.|\n)*?\*\/)/g, "undefined"),
		) !== null
	);
}

/** `[class A extends B]`, as util.inspect writes a class. */
function classBase(fn: object, made: string, tag: string): string {
	const own: unknown = hasOwn(fn, "name")
		? attempt<unknown>(() => Reflect.get(fn, "name"), "")
		: "";
	let base = `class ${own ? String(own) : "(anonymous)"}`;
	if (made !== "Function" && made !== "") base += ` [${made}]`;
	if (tag !== "" && made !== tag) base += ` [${tag}]`;
	if (made === "") return `[${base} extends [null prototype]]`;
	const parent: unknown = Object.getPrototypeOf(fn);
	const superName: unknown =
		parent === null
			? ""
			: attempt<unknown>(() => Reflect.get(Object(parent), "name"), "");
	return superName ? `[${base} extends ${String(superName)}]` : `[${base}]`;
}

function dateText(date: Date): string {
	return Number.isNaN(date.getTime()) ? "Invalid Date" : date.toISOString();
}

/**
 * The name of the class that made an object, read as util.inspect reads it
 * from the first prototype up the chain whose own `constructor` (no getter
 * called) is a named function: `Object` for a plain object, `Function` for
 * a class, `""` for a null prototype. NAMED DEVIATION: when no prototype
 * up the chain names a class, util.inspect writes `Object <prototype>`;
 * flare writes `Object`.
 */
function className(value: object): string {
	let prototype: object | null = Object.getPrototypeOf(value);
	if (prototype === null) return "";
	while (prototype !== null) {
		const made: unknown = Object.getOwnPropertyDescriptor(
			prototype,
			"constructor",
		)?.value;
		if (typeof made === "function") {
			const name: unknown = attempt(() => made.name, "");
			if (typeof name === "string" && name !== "") return name;
		}
		prototype = Object.getPrototypeOf(prototype);
	}
	return "Object";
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
