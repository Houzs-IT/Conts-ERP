import postgres, { type Sql } from "postgres";

const bigintAsNumber = {
  to: 20,
  from: [20],
  parse: (x: string) => Number(x),
  serialize: (x: number | string) => String(x),
};

export const isHyperdriveUrl = (databaseUrl: string): boolean => /hyperdrive\.local|\.workers\.alt[:/]/i.test(databaseUrl);

export function getSql(databaseUrl: string): Sql {
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL / HYPERDRIVE.connectionString is empty. " +
        "Set DATABASE_URL in .dev.vars (local) or bind HYPERDRIVE (prod).",
    );
  }

  return isHyperdriveUrl(databaseUrl)
    ? postgres(databaseUrl, {
        max: 1,
        prepare: false,
        fetch_types: false,
        idle_timeout: 0,
        types: { bigint: bigintAsNumber },
      })
    : postgres(databaseUrl, {
        ssl: "verify-full",
        prepare: false,
        max: 1,
        idle_timeout: 20,
        connect_timeout: 10,
        fetch_types: false,
        types: { bigint: bigintAsNumber },
      });
}

export function resolveDatabaseUrl(env: {
  HYPERDRIVE?: { connectionString: string };
  DATABASE_URL?: string;
}): string {
  return env.DATABASE_URL ?? env.HYPERDRIVE?.connectionString ?? "";
}
