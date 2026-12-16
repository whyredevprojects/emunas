# Shiurim Downloader

A small program that downloads the recorded shiurim of Harav Moshe Wolfson zt"l (the whole audio
archive of emunas, or the parts you choose) to your computer as MP3 files, in tidy folders. It comes
in two forms: a window (for everyone) and a console program (for scripts and servers).

## For everyone

### Which file?

Download it from **https://emunas.com/download/**. The page offers the right file for your computer
and works where github.com is blocked. The same files are on the repository's **Releases** page:

| Your computer | File |
|---|---|
| Windows (most computers) | `Shiurim-Downloader-Windows.exe` |
| Windows on ARM (Surface Pro X, Copilot+ laptops) | `Shiurim-Downloader-Windows-ARM.exe` |
| Mac with an Apple chip (M1, M2, M3, M4…) | `Shiurim-Downloader-Mac-AppleSilicon.zip` |
| Mac with an Intel chip | `Shiurim-Downloader-Mac-Intel.zip` |
| Linux | `Shiurim-Downloader-Linux.zip` |

Not sure which Mac you have? Apple menu → **About This Mac**: "Chip: Apple" or "Processor: Intel".

The files named `Shiurim-Downloader-Console-…` are the console program (see "The console program" below).

### Using it

1. **Windows:** double-click `Shiurim-Downloader-Windows.exe`. **Mac:** double-click the zip to
   unpack it, then double-click **Shiurim Downloader** (drag it to Applications first if you like).
   **Linux:** unzip, then run `./Shiurim-Downloader`.
2. **What to download.** The archive is shown as folders: Yiddish shiurim, English shiurim, Purim
   seudos, and the albums inside them. Everything is ticked the first time. Untick what you don't
   want, or press **Clear** and tick only what you want. Open a folder (the arrow) to pick single
   shiurim. The search box narrows the list: `yiddish bereishis` finds the Bereishis album of the
   Yiddish shiurim. Next to each folder: how many recordings it has, how big they are, and how many are
   already in your folder ("✓ all here", "3 of 10 here").
3. **Version.** **Original** (the recording as it was made) or **Improved by AI** (the same
   recording with the sound improved by AI), or both, which go in separate folders.
4. **Save in.** The suggested folder is `Documents/Shiurim - Harav Moshe Wolfson`. **Choose
   folder…** picks another one, for example on a USB stick.
5. The summary says how much is chosen, how much is already there, how much is left to download, and
   whether the drive has room. Press **Download**.

It downloads 6 files at a time and shows how far it is and how long is left. **You can press Stop or
close the window at any time.** Open the program again later and press Download: it continues where
it stopped. Open it months later and press Download: it fetches whatever is new or updated. It
remembers what you ticked, the version and the folder. **Tick what is already in the folder** ticks
exactly the shiurim you already have, so Download brings just those up to date.

If something goes wrong it says so in plain words, and the details are in `download-log.txt` in the
download folder, for whoever helps you. Unfinished files end in `.part` (with a small `.part.validator`
next to each); everything else in the folder is complete. `download-state.json` remembers which files were already checked, so a rerun starts
quickly; deleting it is harmless.

### "Windows protected your PC" / "cannot be opened" (the program is not signed)

The program is not signed with a paid certificate, so Windows and macOS warn about it the first time.

- **Windows (SmartScreen):** on the blue "Windows protected your PC" box, click **More info**, then
  **Run anyway**.
- **Mac:** right-click (or Control-click) **Shiurim Downloader**, choose **Open**, then click **Open**
  in the box that appears. On newer macOS versions, if there is no Open button: click **Done**, open
  **System Settings → Privacy & Security**, scroll down, click **Open Anyway** next to
  Shiurim Downloader, and confirm. This is needed once.

### The console program

`Shiurim-Downloader-Console` does the same in a terminal. Run with no options, it asks its questions
(which collections, which version, which folder). With options it skips the questions they answer:

```
Shiurim-Downloader-Console --collections yiddish,english --version both --dest /media/usb/Shiurim --yes
```

| Option | |
|---|---|
| `--collections <ids>` | `yiddish`, `english`, `purim` (comma-separated), or `all` |
| `--version <v>` | `original`, `improved` or `both` |
| `--dest <folder>` | where to save |
| `--yes` | ask nothing, start at once (defaults: all collections, original) and don't wait for Enter at the end |
| `--parallel <n>` | files at the same time, 1 to 16 (default 6) |
| `--manifest <url or file>` | another list of files (testing) |

Exit code 0 when everything is complete, 1 when something failed, 2 for bad options, 130 when stopped.
Both programs use the same folder layout and `download-state.json`, so either can continue what the
other started.

## For developers

.NET 10 (LTS), C#, nullable, warnings as errors (`Directory.Build.props`). Four projects:

| Folder | What |
|---|---|
| `core/` | `Emunas.Downloads.Core`, the library both programs use. `core/Engine/` (namespace `Downloads.Engine`) is the download engine and uses only the .NET base library: `DownloadItem`, `FileDownloader`, `DownloadRunner`, `RunCounters`, `VerifiedStore`, `SafePath`, `LocalFiles`, `Folders`, `HttpClients`, `Errors`. `core/Catalog/` (namespace `Emunas.Downloader`) is the Emunas side: the manifest, `CatalogTree` (the folders and recordings the window shows) and `Texts` (the words people see). |
| `src/` | The console program (`EmunasDownloader`), Spectre.Console for the screens. |
| `gui/` | The window (`ShiurimDownloader`): Avalonia 12 with the Fluent theme, CommunityToolkit.Mvvm, compiled bindings. `ViewModels/` holds all the logic and knows nothing of Avalonia, so `tests/GuiTests.cs` drives it without a window. |
| `tests/` | xunit, for all three. |

Why Avalonia: it is the mature cross-platform .NET UI that runs on Windows (x64 and ARM), macOS and
Linux from one XAML project, it publishes as one trimmed self-contained file like the console program
(about 22 MB), and its compiled bindings check the XAML at build time. .NET MAUI has no Linux desktop,
and Uno is heavier for one window. The window's view model is plain C#, so swapping the UI framework
would not touch the logic.

**The engine is shared with the Chassidus archive downloader** (yringler/chassidus-archive), which
keeps a verbatim copy of `core/Engine/`. This folder is the source of truth: change it here first,
then copy it there. Features the Emunas manifest does not use are there for that catalog: files of
unknown size (`DownloadItem.Size` null: the server's length decides, and the finished size is
remembered in `download-state.json` as `size:<bytes>`), and `DownloadSettings.MaxPerHost` for
third-party hosts.

Everything it downloads comes from one manifest, `https://media.emunas.com/downloads/manifest.json`,
the only address built in. `npm run downloads:manifest --workspace=@emunas/audio` writes it (format
and regeneration in `packages/audio/README.md`); it is uploaded by hand. New recordings or a new
collection need a new manifest, not a new program. A manifest with a higher `schemaVersion` than
the program knows makes it ask people to download the newest program.

How a run works:

- **Check by size, no requests.** A file whose size matches the manifest is complete; its MD5 (when
  the manifest has one) is checked once and remembered in `download-state.json`. The server is
  never asked about files already there (R2 bills every request).
- **Resume.** Each file is fetched into `<name>.part`, with `Range: bytes=<have>-` when part of it is
  there, and `If-Range` with the ETag (or Last-Modified) its first response had, kept in
  `<name>.part.validator`: a file that changed on the server comes back whole instead of being appended. After the size and MD5 check it is renamed. Ctrl+C or closing the window leaves `.part`
  files only.
- **Retries.** Dropped connections, timeouts (60 s without data), 429 and 5xx are retried with
  backoff (2, 4, 8… s; `Retry-After` is honoured) up to 6 times per file without progress. 404 and a
  size other than the manifest's ("Changed") fail that file for this run. Disk full and "not allowed
  to write" stop the run.
- **Paths.** Manifest paths are relative, `/`-separated and checked (`SafePath`): no `..`, absolute
  paths, drive letters or characters Windows forbids; the joined path must stay inside the folder.

Build, test, run:

```
cd tools/downloader
dotnet test tests
dotnet run --project gui -- --manifest ../../out/downloads/manifest.json
dotnet run --project src -- --manifest ../../out/downloads/manifest.json --dest /tmp/shiurim --yes
```

The window remembers its choices in `settings.json` under the user's app-data folder
(`%APPDATA%\Shiurim Downloader` on Windows, `~/.config/Shiurim Downloader` on Linux,
`~/Library/Application Support/Shiurim Downloader` on macOS). Set `AVALONIA_TELEMETRY_OPTOUT=1` to stop
Avalonia's build from phoning home (CI does).

The .NET 10 SDK (`global.json` pins the 10.0 feature band, which CI installs too): `apt-get install -y dotnet-sdk-10.0`
on Ubuntu, or from dotnet.microsoft.com.

### Publishing

`./publish.sh [rid …]` builds both programs as self-contained, trimmed single files into `dist/` with
the names above (the console program's with `-Console`), and `SHA256SUMS.txt`. Linux and the console
program on Mac are zipped to keep the executable bit; the window on Mac is a minimal app bundle,
`Shiurim Downloader.app` (an `Info.plist` and the executable), zipped, so it opens from Finder without
a Terminal window. Sizes: the window about 22 MB (Windows x64), 17 MB zipped (Mac), 15 MB zipped
(Linux); the console program 12.5 MB (Windows x64), about 7 MB zipped.

Nothing is code-signed with a certificate (no Authenticode, no Apple Developer ID or notarization),
hence the warnings above. Apple Silicon does insist on an ad-hoc signature, which only macOS's
`codesign` makes: `publish.sh` adds it when run on a Mac and warns otherwise, so Mac files built on
Linux do not start on Apple Silicon Macs.

### Releasing

Push a tag `downloader-vX.Y.Z` (or run the **downloader-release** workflow by hand with that tag):

```
git tag downloader-v1.0.0 && git push origin downloader-v1.0.0
```

`.github/workflows/downloader-release.yml` runs the tests, publishes Windows and Linux on Ubuntu and
the Mac files on a macOS runner (for the ad-hoc signature), and creates the GitHub Release with the
ten files (five for the window, five for the console program), `SHA256SUMS.txt` and a short note for end users (which file, and the SmartScreen and
macOS steps). The version comes from the tag.

Its last job, `.github/workflows/downloader-site.yml`, puts the release on emunas.com for the
download page: it checks the files against `SHA256SUMS.txt`, uploads them to R2 (bucket `emunas`,
`site/files/downloader/latest/<name in lower case>`, with the original name in Content-Disposition)
and then writes the manifest `site/files/downloader/latest.json` (version, date, and each file's
path, size and sha256; `apps/home/scripts/downloader-manifest.ts`). The home Worker serves them at
`/files/downloader/…`. It uploads with an R2 API token of its own (Object Read & Write on `emunas`
only), stored as `DOWNLOADER_R2_ACCESS_KEY_ID` and `DOWNLOADER_R2_SECRET_ACCESS_KEY` on the
`production` environment. To put an existing release on the site (or again), run that workflow by hand:

```
gh workflow run downloader-site.yml --ref main -f tag=downloader-v1.1.0
```
