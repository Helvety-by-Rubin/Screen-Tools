// Builds the Microsoft Store package. It stays unsigned: Microsoft signs it after certification.
import { execSync } from "node:child_process"
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs"

const WINAPP = "@microsoft/winappcli@0.9.0"
const EXE = "helvety-screen-tools.exe"
const SOURCE = "src-tauri/msix"
const OUTPUT = "src-tauri/target/msix"
const STAGING = `${OUTPUT}/package`

const run = (command) =>
  execSync(command, {
    stdio: "inherit",
    env: { ...process.env, WINAPP_CLI_TELEMETRY_OPTOUT: "1" },
  })

/** The Store rejects packages whose version starts with 0, so the major version is one higher. */
function packageVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  if (!match) throw new Error(`Unsupported app version: ${version}`)
  const [, major, minor, patch] = match
  return `${Number(major) + 1}.${minor}.${patch}.0`
}

const { version } = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"))
const storeVersion = packageVersion(version)

run("npm run tauri -- build --no-bundle")

rmSync(OUTPUT, { recursive: true, force: true })
mkdirSync(STAGING, { recursive: true })
cpSync(`src-tauri/target/release/${EXE}`, `${STAGING}/${EXE}`)
cpSync("LICENSE", `${STAGING}/LICENSE`)
cpSync(`${SOURCE}/Assets`, `${STAGING}/Assets`, { recursive: true })

const output = `${OUTPUT}/Screen.Tools_${version}_x64.msix`
run(
  `npx --yes ${WINAPP} pack ${STAGING} --manifest ${SOURCE}/Package.appxmanifest --version ${storeVersion} --output ${output} --no-sign`,
)
console.log(`${output} (package version ${storeVersion})`)
