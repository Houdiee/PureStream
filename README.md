<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/mark-white.png">
    <img src="brand/mark-black.png" alt="" width="44" align="absmiddle">
  </picture>
  PureStream
</h1>

<p align="center">
  <strong>Censor sexual content in any show or movie</strong>
</p>

<p align="center">
  <a href="https://purestream.dev"><img src="https://img.shields.io/badge/website-purestream.dev-22c55e.svg" alt="Website: purestream.dev"></a>
  <img src="https://img.shields.io/badge/Chrome-MV3-4285F4.svg" alt="Chrome">
  <img src="https://img.shields.io/badge/Firefox-140%2B-FF7139.svg" alt="Firefox 140+">
</p>

<p align="center">
  <a href="#install">Install</a> •
  <a href="#development">Development</a>
</p>

<p align="center">
  <img src="store/images/promo-marquee.png" alt="A scene blurred on a streaming site, with PureStream's popup open" width="100%">
</p>

A browser extension that skips, blurs or blacks out sexual scenes in shows and movies, on the streaming sites you
already use. Free, with no account.

## Works on

<p align="center">
  <img src="docs/images/works-on.png" alt="Netflix, Prime Video, HBO Max, Paramount+, Disney+, Crunchyroll and Apple TV" width="100%">
</p>

## Install

Coming to the Chrome Web Store and Firefox Add-ons, linked from [purestream.dev](https://purestream.dev). Edge, Brave,
Opera, Vivaldi and Arc use the Chrome Web Store.

## Development

- [`extension/`](extension): the extension (WXT, React, TypeScript)
- [`api/`](api): the API that turns reports into scenes (Go, Postgres)
- [`website/`](website): purestream.dev (Vite, a Cloudflare Worker)

You need Docker, Go 1.26, Node 24 and pnpm 10 (or `nix develop`, which has them).

```sh
# The API, left running
cd api
docker compose up -d             # Postgres on :5432
printf 'PORT=8080\nPURESTREAM_DEV=1\nDATABASE_URL=postgres://purestream:purestream@localhost:5432/purestream?sslmode=disable\n' > .env.local
go run ./cmd/api                 # the API on :8080

# The extension, in another terminal
cd extension
pnpm install
pnpm run dev                     # builds .output/chrome-mv3 and rebuilds on every change
```

Then load `extension/.output/chrome-mv3` in Chrome as an unpacked extension (`chrome://extensions`, Developer mode,
Load unpacked), and open a supported site. `pnpm run dev:firefox` runs it in Firefox instead.

## Contributing

Bugs and ideas go in the [issues](https://github.com/Houdiee/PureStream/issues); "Report a bug" in the popup's Settings opens one.
Before a pull request, see [`CONTRIBUTING.md`](CONTRIBUTING.md).

## License

The code: [PolyForm Noncommercial 1.0.0](LICENSE): free for personal and other non-commercial use, changes and sharing;
no commercial use.

The data: the scenes PureStream's API serves (`https://api.purestream.dev/`, its requests in
[`docs/api.md`](docs/api.md)) are open data under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): use them for
anything, commercial use included, crediting PureStream. Anyone may call the API within its rate limits. Report only
scenes you watched: reports from scripts or made up may be removed.
