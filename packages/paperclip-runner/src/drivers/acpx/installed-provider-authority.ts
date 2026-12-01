import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export function resolveInstalledProviderAuthority(moduleUrl: string): { root: string; manifest: string } | undefined {
  const url = new URL(moduleUrl);
  if (url.protocol !== "file:") return undefined;
  const modulePath = fileURLToPath(url);
  const suffix = "/dist/vendor/paperclip-runner/drivers/acpx/installation-integrity.js";
  if (!modulePath.endsWith(suffix)) return undefined;
  const serverRoot = modulePath.slice(0, -suffix.length);
  if (!isAbsolute(serverRoot) || resolve(serverRoot) !== serverRoot || realpathSync(serverRoot) !== serverRoot) {
    throw new Error("Installed ACPX server authority must be a canonical package directory");
  }
  for (const relative of ["", "dist", "dist/vendor", "dist/vendor/paperclip-runner", "dist/vendor/paperclip-runner/drivers", "dist/vendor/paperclip-runner/drivers/acpx"]) {
    const path = join(serverRoot, relative);
    const metadata = lstatSync(path);
    if (!metadata.isDirectory() || metadata.isSymbolicLink() || realpathSync(path) !== path) {
      throw new Error("Installed ACPX server authority escapes its package layout");
    }
  }
  const moduleMetadata = lstatSync(modulePath);
  if (!moduleMetadata.isFile() || moduleMetadata.isSymbolicLink() || realpathSync(modulePath) !== modulePath) {
    throw new Error("Installed ACPX verifier must remain in its package layout");
  }
  const manifest = join(serverRoot, "package.json");
  const fd = openSync(manifest, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = fstatSync(fd, { bigint: true });
    if (!before.isFile() || before.size < 1n || before.size > 256n * 1024n) {
      throw new Error("Installed ACPX server manifest must be a bounded regular file");
    }
    const bytes = readFileSync(fd);
    const after = fstatSync(fd, { bigint: true });
    const named = lstatSync(manifest, { bigint: true });
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size
      || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs
      || named.dev !== before.dev || named.ino !== before.ino || named.isSymbolicLink()
      || bytes.length !== Number(before.size) || realpathSync(manifest) !== manifest) {
      throw new Error("Installed ACPX server manifest changed during admission");
    }
    const value = JSON.parse(bytes.toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)
      || !Object.hasOwn(value, "name") || value.name !== "@paperclipai/server") {
      throw new Error("Installed ACPX verifier requires the owning server package");
    }
  } finally {
    closeSync(fd);
  }
  return { root: resolveProviderDependencyRoot(serverRoot), manifest };
}

function resolveProviderDependencyRoot(serverRoot: string): string {
  const workspaceRoot = dirname(serverRoot);
  const nodeModules = join(workspaceRoot, "node_modules");
  const pnpmStore = join(nodeModules, ".pnpm");
  if (!existsSync(nodeModules) || !existsSync(pnpmStore)) return serverRoot;
  const nodeModulesMetadata = lstatSync(nodeModules);
  const storeMetadata = lstatSync(pnpmStore);
  if (
    !nodeModulesMetadata.isDirectory() ||
    nodeModulesMetadata.isSymbolicLink() ||
    realpathSync(nodeModules) !== nodeModules ||
    !storeMetadata.isDirectory() ||
    storeMetadata.isSymbolicLink() ||
    realpathSync(pnpmStore) !== pnpmStore
  ) return serverRoot;

  for (const name of [
    "@agentclientprotocol/claude-agent-acp",
    "@agentclientprotocol/codex-acp",
  ]) {
    const packageLink = join(serverRoot, "node_modules", name);
    if (!existsSync(packageLink)) continue;
    if (realpathSync(packageLink).startsWith(`${pnpmStore}${sep}`)) {
      return workspaceRoot;
    }
  }
  return serverRoot;
}
