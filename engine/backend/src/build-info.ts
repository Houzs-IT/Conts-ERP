export const GIT_SHA: string = "dev";

export function resolveBuildSha(
  bundled: string,
  envSha: string | null | undefined,
): string | null {
  return (bundled !== "dev" ? bundled : null) ?? envSha ?? null;
}
