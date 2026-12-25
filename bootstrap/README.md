# Bootstrap the compiler

The compiler runs on Windows x64. Its source is written in EvaScript. To break the circular build dependency, this checkout includes one 150,528-byte Windows executable from the 1.0 compiler. The original compiler was produced using an earlier interpreter. The interpreter is unnecessary for this build.

The seed's [source manifest](seed/compiler/sources.txt), [runtime manifest](seed/compiler/sdk.txt) and ten source files were recovered from the seed's embedded SDK. These are the inputs to the seed, separate from the current [compiler](../compiler/src).

## Verify before running

From the repository root, review the source and check the expected SHA-256 before executing the seed.

```powershell
Get-FileHash .\bootstrap\eva-1.0-windows-x64.exe -Algorithm SHA256
```

```text
0E6E985761E63465FEAFDF31B05064E825ED2D836447D83AF8C6746A788E19B2
```

The following commands reconstruct the old binary, compile the current checkout and use the resulting compiler's embedded SDK for a second build.

```powershell
New-Item -ItemType Directory -Path bin -Force | Out-Null
.\bootstrap\eva-1.0-windows-x64.exe self --sdk bootstrap/seed -o bin/seed-proof.exe
.\bootstrap\eva-1.0-windows-x64.exe self --sdk . -o eva.exe
.\eva.exe self -o bin/proof.exe
Get-FileHash .\bootstrap\eva-1.0-windows-x64.exe, .\bin\seed-proof.exe
Get-FileHash .\eva.exe, .\bin\proof.exe
```

Each pair must match. The [verification script](../tools/check.ps1) runs these assertions automatically and checks the generated targets. A matching rebuild demonstrates reproducibility under this seed. It cannot independently establish trust in the first executable. Review the seed and use an isolated Windows environment if you need a separate trust boundary.

After editing the current compiler, rebuild with `self --sdk .`. Plain `self` rebuilds the embedded compiler even when the checkout has changed. For an editable copy of the embedded SDK, run `.\eva.exe sdk -o bin/extracted-sdk` with a new output path.
