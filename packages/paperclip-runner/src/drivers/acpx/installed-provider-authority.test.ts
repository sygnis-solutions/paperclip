import { mkdtemp, mkdir, writeFile, symlink, rm, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { resolveInstalledProviderAuthority } from "./installed-provider-authority.js";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function fixture(name = "@paperclipai/server") {
  const root = await realpath(await mkdtemp(join(tmpdir(), "installed-acpx-authority-")));
  roots.push(root);
  const directory = join(root, "dist/vendor/paperclip-runner/drivers/acpx");
  await mkdir(directory, { recursive: true });
  const module = join(directory, "installation-integrity.js");
  await writeFile(module, "export {};\n");
  const manifest = join(root, "package.json");
  await writeFile(manifest, JSON.stringify({ name }));
  return { root, module, manifest };
}

async function pnpmWorkspaceFixture(withProviderLink = true) {
  const workspaceRoot = await realpath(await mkdtemp(join(tmpdir(), "installed-acpx-workspace-")));
  roots.push(workspaceRoot);
  const serverRoot = join(workspaceRoot, "server");
  const directory = join(serverRoot, "dist/vendor/paperclip-runner/drivers/acpx");
  const module = join(directory, "installation-integrity.js");
  const manifest = join(serverRoot, "package.json");
  const providerDirectory = join(
    workspaceRoot,
    "node_modules/.pnpm/claude-agent-acp@0.73.0/node_modules/@agentclientprotocol/claude-agent-acp",
  );
  const providerLink = join(serverRoot, "node_modules/@agentclientprotocol/claude-agent-acp");
  await Promise.all([
    mkdir(directory, { recursive: true }),
    mkdir(providerDirectory, { recursive: true }),
    mkdir(join(serverRoot, "node_modules/@agentclientprotocol"), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(module, "export {};\n"),
    writeFile(manifest, JSON.stringify({ name: "@paperclipai/server" })),
    writeFile(join(providerDirectory, "package.json"), JSON.stringify({
      name: "@agentclientprotocol/claude-agent-acp",
      version: "0.73.0",
    })),
  ]);
  if (withProviderLink) await symlink(providerDirectory, providerLink, "dir");
  return { workspaceRoot, serverRoot, module, manifest };
}

describe("installed provider authority", () => {
  it("derives the owning server only from the normal installed verifier layout", async () => {
    const f = await fixture();
    expect(resolveInstalledProviderAuthority(pathToFileURL(f.module).href)).toEqual({ root: f.root, manifest: f.manifest });
    expect(resolveInstalledProviderAuthority(pathToFileURL(join(f.root, "src/drivers/acpx/installation-integrity.ts")).href)).toBeUndefined();
    expect(resolveInstalledProviderAuthority(pathToFileURL(join(f.root, "dist/drivers/acpx/installation-integrity.js")).href)).toBeUndefined();
  });

  it("uses the pnpm workspace root for provider links into its virtual store", async () => {
    const f = await pnpmWorkspaceFixture();
    expect(resolveInstalledProviderAuthority(pathToFileURL(f.module).href)).toEqual({
      root: f.workspaceRoot,
      manifest: f.manifest,
    });
  });

  it("does not widen the root for an unrelated pnpm store", async () => {
    const f = await pnpmWorkspaceFixture(false);
    expect(resolveInstalledProviderAuthority(pathToFileURL(f.module).href)).toEqual({
      root: f.serverRoot,
      manifest: f.manifest,
    });
  });

  it("rejects a substituted package owner", async () => {
    const f = await fixture("unrelated-package");
    expect(() => resolveInstalledProviderAuthority(pathToFileURL(f.module).href)).toThrow("owning server package");
  });

  it("rejects a symlinked manifest before adopting its declarations", async () => {
    const f = await fixture();
    const other = join(f.root, "other.json");
    await writeFile(other, JSON.stringify({ name: "@paperclipai/server" }));
    await rm(f.manifest);
    await symlink(other, f.manifest);
    expect(() => resolveInstalledProviderAuthority(pathToFileURL(f.module).href)).toThrow();
  });

  it("rejects a redirected verifier directory", async () => {
    const f = await fixture();
    const old = join(f.root, "dist/vendor/paperclip-runner/drivers/acpx");
    const other = join(f.root, "other");
    await mkdir(other);
    await writeFile(join(other, "installation-integrity.js"), "export {};\n");
    await rm(old, { recursive: true });
    await symlink(other, old);
    expect(() => resolveInstalledProviderAuthority(pathToFileURL(f.module).href)).toThrow("package layout");
  });

  it.each(["", " ".repeat(256 * 1024 + 1)])("rejects unbounded or empty owner metadata", async contents => {
    const f = await fixture();
    await writeFile(f.manifest, contents);
    expect(() => resolveInstalledProviderAuthority(pathToFileURL(f.module).href)).toThrow("bounded regular file");
  });
});
