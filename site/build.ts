// Builds the site into site/dist. opensource.rising.sh serves one path per
// package, so the pages go under dist/downloader/, beside the two install
// scripts the install command downloads. Cloudflare reads _headers only at the
// root of dist.
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const site = import.meta.dir;
const repo = join(site, "..");
const dist = join(site, "dist");
const base = join(dist, "downloader");
const url = "https://opensource.rising.sh/downloader/";

await rm(dist, { recursive: true, force: true });

const folio = Bun.spawnSync(["bunx", "folio", "build", "--url", url], {
  cwd: site,
  stdio: ["inherit", "inherit", "inherit"],
});
if (folio.exitCode !== 0) throw new Error("folio build failed");

await mkdir(dist, { recursive: true });
await cp(join(site, ".folio"), base, { recursive: true });
await rm(join(site, ".folio"), { recursive: true, force: true });
await cp(join(repo, "apps/cli/install.sh"), join(base, "install.sh"));
await cp(join(repo, "apps/cli/install.ps1"), join(base, "install.ps1"));

const folio_headers = Bun.file(join(base, "_headers"));
const headers = (await folio_headers.exists())
  ? await folio_headers.text()
  : "";
await rm(join(base, "_headers"), { force: true });
await writeFile(
  join(dist, "_headers"),
  `${headers.trimEnd()}\n/downloader/install.sh\n  Content-Type: text/plain; charset=utf-8\n/downloader/install.ps1\n  Content-Type: text/plain; charset=utf-8\n`.trimStart(),
);
