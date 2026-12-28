# Contributing to GIDE

Report bugs and propose changes in [GitHub issues](https://github.com/nkschmidt/gide/issues). Include the GIDE version, OS/CPU, reproduction steps and relevant redacted logs. Never include credentials, private repository content or task databases in a public report.

Follow the [source setup in README](README.md#build-from-source). Use Node.js 24 and Yarn Classic 1.22.22, install locked dependencies, then run:

```sh
yarn test
yarn build
```

Keep the task engine independent of model providers, tools and chat channels. Decisions about development belong to the model and editable workflows; policies and approval guards are enforced by the engine. Add capabilities through existing interfaces. Preserve cancellation, repository scope, task isolation, history and source freshness. See [architecture](docs/ARCHITECTURE.md) and [engine boundaries](docs/ENGINE_BOUNDARIES.md).

Test the behavior affected by a change. For UI work, check small windows, keyboard interaction, long content and active approvals. For packaging changes, verify the shipped executable in both desktop and headless modes. Keep documentation and default project templates consistent with the final behavior.

Describe the concrete problem, resulting behavior and validation in pull requests. Preserve license notices on retained upstream code. GIDE uses the [MIT license](LICENSE); its upstream foundation is credited in [NOTICE.md](NOTICE.md).

Release instructions are maintained in [packaging/release/README.md](packaging/release/README.md).
