# @NAME@

Edit `src/main.eva` and `src/model.eva`. The project uses the standard library
embedded in EvaScript. Run these commands from this directory.

```text
eva build
eva test
eva pack
```

Keep executable test scripts under `tests/`. Use `assets/` for resources,
`platforms/` for platform adapters and `scripts/` for project-specific tools.
List public files in `app.json`, e.g. `"assets": ["assets/logo.png"]`.
Generated files live under `build/`. Find the finished application under
`dist/` and the portable ZIP under `dist/packages/`.
