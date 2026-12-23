// Stand-in for the docker CLI, so local-ci.mjs can be tested with no Docker, no network and no images.
// Every call is appended to FAKE_DOCKER_LOG as a JSON array. Behaviour:
//   info                      exit FAKE_DOCKER_INFO (default 0)
//   rm / volume               exit 0
//   pull <image>              exit FAKE_PULL_RC (default 0)
//   image inspect ... <image> prints <image without tag>@sha256:<64 hex made from the image name>
//   run ... bash -c <prep>    exit FAKE_PREP_RC (default 0); fails if /ci has no src.tar
//   run -d ... (services)     exit 0
//   exec ... ci-services.sh   exit FAKE_SERVICES_RC (default 0)
//   run ... /ci/ci-run.sh m   acts out FAKE_STEPS, a JSON list of [name, exitCode, logText], in the /out folder:
//                             one log per step and one steps.tsv line each; copies /ci/ci-run.sh to /out/ci-run.seen;
//                             writes FAKE_WRITE_VALUE to FAKE_WRITE_FILE, then sleeps FAKE_SLEEP_MS; exits FAKE_RUN_RC
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
if (process.env.FAKE_DOCKER_LOG) fs.appendFileSync(process.env.FAKE_DOCKER_LOG, JSON.stringify(argv) + "\n");
const mounts = {};
argv.forEach((a, i) => {
  if (argv[i - 1] !== "-v") return;
  const m = a.match(/^(.*):(\/[^:]*)(?::ro)?$/);
  if (m) mounts[m[2]] = m[1];
});
const sub = argv[0];
if (sub === "info") process.exit(Number(process.env.FAKE_DOCKER_INFO || 0));
if (sub === "rm" || sub === "volume") process.exit(0);
if (sub === "pull") process.exit(Number(process.env.FAKE_PULL_RC || 0));
if (sub === "image" && argv[1] === "inspect") {
  const image = argv[argv.length - 1];
  const hex = [...image].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, "0").repeat(8);
  console.log(`${image.replace(/:[^/:]+$/, "")}@sha256:${hex}`);
  process.exit(0);
}
if (sub === "exec") process.exit(Number(process.env.FAKE_SERVICES_RC || 0));
if (sub === "run") {
  if (argv.includes("-d")) process.exit(0);
  if (argv.includes("-c")) {
    if (!fs.existsSync(path.join(mounts["/ci"], "src.tar"))) process.exit(5);
    process.exit(Number(process.env.FAKE_PREP_RC || 0));
  }
  if (argv.includes("/ci/ci-run.sh")) {
    if (process.env.FAKE_WRITE_FILE) fs.writeFileSync(process.env.FAKE_WRITE_FILE, process.env.FAKE_WRITE_VALUE || "");
    if (process.env.FAKE_SLEEP_MS) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_SLEEP_MS)));
    const out = mounts["/out"];
    fs.copyFileSync(path.join(mounts["/ci"], "ci-run.sh"), path.join(out, "ci-run.seen"));
    for (const [name, rc, log = ""] of JSON.parse(process.env.FAKE_STEPS || "[]")) {
      fs.writeFileSync(path.join(out, `${name}.log`), log);
      fs.appendFileSync(path.join(out, "steps.tsv"), `${name}\t${rc}\t1\n`);
    }
    process.exit(Number(process.env.FAKE_RUN_RC || 0));
  }
}
process.exit(0);
