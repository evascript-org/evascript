# App projects

[简体中文](projects.zh-CN.md) · [Language](language.md) · [Build targets](targets.md)

EvaScript 3.5 ships the project commands, templates and standard library inside
the compiler. A standalone Windows x64 or Linux x86-64 binary can create,
build, test and package a project offline. No checkout, Node, Git or system
installation is needed for these commands. The optional Android APK step
requires the Android toolchain.

## Start from a download

On Windows x64, [install EvaScript 3.5.1](https://github.com/evascript-org/evascript/releases/tag/v3.5.1)
with the MSI. Open a new terminal and run `eva --version`. If it prints
`EvaScript 3.5.1`, go straight to `eva new Counter` below.

For a portable setup, extract the matching [3.5.0 release](https://github.com/evascript-org/evascript/releases/tag/v3.5.0)
in a trusted location. On Windows, open PowerShell in the directory containing
`eva.exe`. Add it to the current session and choose a writable parent folder.

```powershell
$env:Path = "$PWD;$env:Path"
Set-Location $HOME
```

On Linux, open a shell next to `eva` from the Linux tarball.

```sh
export PATH="$PWD:$PATH"
cd "$HOME"
```

Try the default counter, then open `dist/web/Counter.html` offline.

```text
eva new Counter
cd Counter
eva build
eva test
eva pack
```

Without changing PATH you can also run `.\eva.exe new Counter` followed
by `.\eva.exe pack Counter` from the Windows download directory. Use `./eva`
on Linux. Choose an unused directory name. The parent must exist. Use an
ASCII letter first, then letters, digits, `-` or `_`, up to 64 characters
in total. Windows device names are reserved on both hosts.

An optional `"goal": "assets/dispatch.goal"` in `app.json` runs the
embedded solver before build, test or pack. Import the generated
`../build/goal/decision.eva` from `src/`. The path must be a relative
`.goal` file under `assets/`. Keep rules out of the list of packaged
assets unless they are intentionally public. An unresolved goal stops
the command and preserves the previous decision.

## Templates and output

| Command | Default output inside the new project |
| --- | --- |
| `eva new Counter` or `eva new Counter --template web` | `dist/web/Counter.html` with embedded WebAssembly |
| `eva new Orders --template goal` | [Generate a decision from rules](goals.md), then build a native console app for the current host |
| `eva new Relay --template evolution` | [5.0 handoff](evolution.md) console project with [automatic inventory reconstruction](synthesis.md), a live queue, tests and handoff programs |
| `eva new Tool --template console` | `dist/windows/Tool.exe` or `dist/linux/Tool.elf` on the current host |
| `eva new Desk --template desktop` | `dist/windows/Desk.exe`, a native Windows UI |
| `eva new Phone --template android` | `dist/android/eva_native.c` and `eva_native.h` |

`eva build`, `eva test` and `eva pack` search upwards from the current
directory for the nearest `app.json`. Pass a directory or `--root DIR` to
select one explicitly. For example, from the parent of `Tool` run
`eva pack Tool --target linux` to cross-compile for Linux. All three commands
accept `--target windows|linux|web|wasm|android` and the corresponding
shorthand such as `--wasm`. The program must support the selected target.
A console entry can produce a `.wasm` module. A web page needs a UI entry.

Existing commands such as `eva build --web src/main.eva -o preview.html`
keep their single-file behavior. `eva package` continues to manage source
locks and evidence. Use `eva pack` to distribute an application.

## Files under your project

```text
Counter/
  app.json
  README.md
  .gitignore
  src/main.eva         application entry
  src/model.eva        shared state transitions
  tests/smoke.eva      executable tests
  assets/              public resources you select
  platforms/           optional platform adapters
  scripts/             optional developer tools
  build/web/           generated files
  dist/web/            application and declared resources
  dist/packages/       Counter.zip
```

Keep source and tests under version control. The last three directories are
generated and ignored. Edit `src/model.eva` and its tests together. Both
the application and the tests import the same module.

```json
{
  "format": "eva-app/1",
  "id": "Counter",
  "title": "Counter",
  "product": "Counter",
  "kind": "web",
  "entry": "src/main.eva",
  "assets": []
}
```

`id` identifies the project. `product` defaults to `id` and controls output
names. Both follow the directory naming rules. `kind` chooses the default
target. `entry` names an existing `.eva` file under `src/`. Use relative
paths with forward slashes and ordinary directories. Links, dot segments
and absolute paths are rejected for entries and assets.

For example, create `assets/logo.png` and list `"assets": ["assets/logo.png"]`.
The file is copied alongside the output with its relative path. These are
loose files for distribution. Referencing them in a program or embedding
them into Android resources is a separate step.

## Tests and packaging

- `eva build` compiles into `build/<target>/` and publishes to `dist/<target>/`.
  Only a freshly created `build/` gets a `.eva-build` ownership marker.
- `eva test` checks the entry for the selected target, then runs each visible
  `.eva` file under `tests/` in sorted directory order on the current host.
  Name every test as a runnable script. Store helper modules outside that tree.
  Missing tests, compile errors and failed assertions return a nonzero exit code.
- `eva pack` runs those tests first and rebuilds. The ZIP contains the current
  outputs, declared assets and `README.md` if present. It skips unrelated files
  and earlier builds. A test failure preserves the existing ZIP. The next
  successful pack of the same product replaces `dist/packages/<product>.zip`,
  so save it separately to retain multiple targets.
- The manifest is limited to 1 MiB and the complete stored ZIP to 64 MiB.
  Keep large media libraries separate from the distributable.
- Run tests and packaging only on trusted projects. They execute the project's
  tests locally. The commands do not invoke scripts from `scripts/`.

## Android

`eva pack Phone` produces a native source kit on either host. It includes
`native/`, the Android host, `android.json` and a build script. The project
uses the first entry in `android` for its label and package identifier.

```json
{"android": [{"id": "phone", "title": "Phone", "applicationId": "org.example.phone"}]}
```

For `--apk` keep the Windows release's `android/` directory next to `eva.exe`.
The compiler checks these files against its embedded sources before invoking
the installed SDK script. Install [the Android prerequisites](android-native.md), including
PowerShell 7.4+, JDK 17, SDK platform 36, Build Tools 36 and the NDK. Set
`JAVA_HOME` and `ANDROID_SDK_ROOT`. Set `ANDROID_NDK_HOME` for a custom NDK.
For PowerShell outside `Program Files\PowerShell\7`, set
`$env:EVASCRIPT_PWSH = (Get-Command pwsh.exe).Source`. Run `eva pack Phone --apk`
to also write `dist/android/Phone-debug.apk`. With an extracted source kit,
run `pwsh -File ./android/Pack-Project.ps1` in its root to create `app-debug.apk`.
Both produce a signed development build and leave devices untouched.
Production signing and store submission remain separate steps.
