/* One question to the database, one round trip (taken from Hookka's pg-one-trip.ts, live there since 29 Dec 2026).

   postgres.js without prepared statements sends a question with values in two trips: first the text, to hear the type of
   each value, then the values. The types belong to the text, so this server instance keeps them: from the second time on
   text and values go out together, as the same messages. The database still decides every type; only the wait is gone.

   A question with values goes alone: nothing is sent behind it before its answer. Hookka's first version did send more,
   and connections dropped under load. Questions without values are left exactly as the driver sends them.

   A question must not fail while the driver writes it, or every later answer would reach the wrong question. So each
   value is written here first, and what cannot be written is never sent. */
import type { Sql } from "postgres";

type Write = Record<number, ((value: unknown) => unknown) | undefined>;
/** What the driver keeps on a question (postgres.js 3.4, src/connection.js `build`). */
type Question = Promise<unknown> & { statement?: { types: number[] } | null; execute?: () => unknown };
type Unsafe = (text: string, values?: unknown[], options?: object) => Question;
type Scope = { unsafe: Unsafe; begin?: Transaction; savepoint?: Transaction };
type Transaction = (...args: [...string[], (scope: Scope) => unknown]) => Promise<unknown>;

/** The driver sends nothing more on a connection while this answers false. */
const ALONE = { onexecute: () => false };

/* Hyperdrive may keep a SELECT that arrives in one trip for a minute, unless its text names a changing function. Caching
   is off for every Conts database; this keeps figures exact if somebody turns it on. */
const NEVER_CACHED = "/* now() */ ";
const READS = /^\s*(select|with)\b/i;

/** Letters of text one server instance keeps; then it starts over. */
const MOST_LETTERS = 4_000_000;
/** A longer text is a list of ids that hardly comes twice. */
const LONGEST_TEXT = 20_000;
/** The driver's own limit. */
const MOST_VALUES = 65_534;

/** The type of every value, by the text and the types the driver names itself. */
const typesOf = new Map<string, number[]>();
let letters = 0;

/** What the driver tells the database from the value alone (`inferType`); 0 = the database says it. */
function ownType(value: unknown): number {
  if (typeof value === "boolean") return 16;
  if (typeof value === "bigint") return 20;
  if (value instanceof Date) return 1184;
  if (value instanceof Uint8Array) return 17;
  return Array.isArray(value) ? ownType(value[0]) : 0;
}

const keyOf = (text: string, values: unknown[]) => `${values.map(ownType).join(",")}|${text}`;

const failure = (code: string, message: string) => Object.assign(new Error(`${code}: ${message}`), { code });

function written(value: unknown, type: number, write: Write): string {
  const text = write[type] ? write[type](value) : `${value}`;
  if (typeof text !== "string") throw new TypeError("a value for the database could not be written");
  return text;
}

function ask(unsafe: Unsafe, write: Write, question: string, values: unknown[]): Question {
  const text = READS.test(question) ? NEVER_CACHED + question : question;
  const key = keyOf(text, values);
  const types = typesOf.get(key);
  let ready: unknown[];
  try {
    if (values.length >= MOST_VALUES) throw failure("MAX_PARAMETERS_EXCEEDED", "Max number of parameters (65534) exceeded");
    ready = values.map((value, i) => {
      if (value === undefined) throw failure("UNDEFINED_VALUE", "Undefined values are not allowed");
      const own = ownType(value);
      if (value === null || !(own || types)) return value;
      const out = written(value, own || types![i], write);
      return own ? value : out;
    });
  } catch (e) {
    return Promise.reject(e);
  }
  const asked = unsafe(text, ready, ALONE);
  if (types) Reflect.defineProperty(asked, "describeFirst", { get: () => false, set() {} });
  /* Every answer names the types again, so a column that got another type is noticed. */
  const learn = () => {
    const now = asked.statement?.types;
    if (!now || now.length !== values.length || !now.every(Boolean) || text.length > LONGEST_TEXT) return;
    if (!typesOf.has(key)) {
      if (letters + key.length > MOST_LETTERS) {
        typesOf.clear();
        letters = 0;
      }
      letters += key.length;
    }
    typesOf.set(key, now);
  };
  asked.then(learn, learn);
  return asked;
}

/** The same client, asking in one trip; so do the handles its transactions and savepoints hand out. */
export function oneTrip(client: Sql): Sql {
  const write = client.options.serializers as Write;
  const teach = (scope: Scope): Scope => {
    const { unsafe, begin, savepoint } = scope;
    const inside = (run: Transaction): Transaction => (...args) => {
      const work = args.pop() as (scope: Scope) => unknown;
      return run(...(args as string[]), (inner: Scope) => work(teach(inner)));
    };
    scope.unsafe = (text, values, options) =>
      values?.length && !options ? ask(unsafe, write, text, values) : unsafe(text, values, options);
    if (begin) scope.begin = inside(begin);
    if (savepoint) scope.savepoint = inside(savepoint);
    return scope;
  };
  return teach(client as unknown as Scope) as unknown as Sql;
}
