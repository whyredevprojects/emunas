# Shiurim Downloader

A small program that downloads the recorded shiurim of Harav Moshe Wolfson zt"l (the whole audio
archive of emunas, or the parts you choose) to your computer as MP3 files, in tidy folders.

## For everyone

### Which file?

Download it from the repository's **Releases** page:

| Your computer | File |
|---|---|
| Windows (most computers) | `Shiurim-Downloader-Windows.exe` |
| Windows on ARM (Surface Pro X, Copilot+ laptops) | `Shiurim-Downloader-Windows-ARM.exe` |
| Mac with an Apple chip (M1, M2, M3, M4…) | `Shiurim-Downloader-Mac-AppleSilicon.zip` |
| Mac with an Intel chip | `Shiurim-Downloader-Mac-Intel.zip` |
| Linux | `Shiurim-Downloader-Linux.zip` |

Not sure which Mac you have? Apple menu → **About This Mac**: "Chip: Apple" or "Processor: Intel".

### Running it

1. **Windows:** double-click `Shiurim-Downloader-Windows.exe`. **Mac:** double-click the zip to
   unpack it, then double-click `Shiurim-Downloader`. A window opens and asks a few questions.
2. Choose which shiurim you want (Yiddish, English, Purim seudos; all are ticked to start with).
3. Choose the version: **Original** (the recording as it was made) or **Improved by AI** (the same
   recording with the sound improved by AI), or both, which go in separate folders.
4. Choose the folder. Press Enter for the suggested one, `Documents/Shiurim - Harav Moshe Wolfson`,
   or type another one, for example a USB stick.
5. Check the summary (how much it is, how much is already there, how much space is free) and press
   Enter to start.

It downloads 6 files at a time and shows how far it is and how long is left. **You can close the
window at any time.** Run the program again later and it continues where it stopped. Run it again
months later and it fetches whatever is new or updated. At the end it says what it did; press Enter
to close the window. If something goes wrong it says so in plain words, and the details are in
`download-log.txt` in the download folder, for whoever helps you.

Unfinished files end in `.part`; everything else in the folder is complete. `download-state.json`
remembers which files were already checked, so a rerun starts quickly; deleting it is harmless.

### "Windows protected your PC" / "cannot be opened" (the program is not signed)

The program is not signed with a paid certificate, so Windows and macOS warn about it the first time.

- **Windows (SmartScreen):** on the blue "Windows protected your PC" box, click **More info**, then
  **Run anyway**.
- **Mac:** right-click (or Control-click) `Shiurim-Downloader`, choose **Open**, then click **Open**
  in the box that appears. On newer macOS versions, if there is no Open button: click **Done**, open
  **System Settings → Privacy & Security**, scroll down, click **Open Anyway** next to
  Shiurim-Downloader, and confirm. This is needed once.
- **Linux:** unzip, then run `./Shiurim-Downloader` in a terminal.

### Options (for power users)

With no options it asks its questions. With options it skips the questions they answer:

```
Shiurim-Downloader --collections yiddish,english --version both --dest /media/usb/Shiurim --yes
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

## For developers

The program is a .NET 10 (LTS) console app (`src/`, C#, nullable, warnings as errors) with Spectre.Console
for the screens; tests in `tests/` (xunit).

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
  there. After the size and MD5 check it is renamed. Ctrl+C or closing the window leaves `.part`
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
dotnet run --project src -- --manifest ../../out/downloads/manifest.json --dest /tmp/shiurim --yes
```

The .NET 10 SDK (`global.json` pins the 10.0 feature band, which CI installs too): `apt-get install -y dotnet-sdk-10.0`
on Ubuntu, or from dotnet.microsoft.com.

### Publishing

`./publish.sh [rid …]` builds self-contained, trimmed single-file programs into `dist/` with the
names above (Mac and Linux zipped, to keep the executable bit) and `SHA256SUMS.txt`. Sizes
(1.0.0): Windows x64 12.1 MB, Windows ARM 12.2 MB, Mac zips 6.5 and 7.0 MB, Linux zip 7.1 MB
(about 13 MB unpacked).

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
five files, `SHA256SUMS.txt` and a short note for end users (which file, and the SmartScreen and
macOS steps). The version comes from the tag.
