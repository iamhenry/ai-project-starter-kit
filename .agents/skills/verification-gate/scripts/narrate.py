#!/usr/bin/env python3
"""Add spoken lines to a copy of a clip, using only tools already on this computer.

Usage: narrate.py CLIP [LINES] [--voice COMMAND]

Without LINES it only checks this computer and prints the next step.
LINES is a text file, one moment per row, times in seconds:
    0 | 6.5 | The question card sits under the message that asked for it.
"""
import argparse
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

MAX_SILENCE = 5.0  # seconds a row may stay without speech
PAUSE = 0.6  # seconds after each line
SAY = "say -f {input_path} -o {output_path} --file-format=WAVE --data-format=LEI16@22050"
ESPEAK = "espeak-ng -f {input_path} -w {output_path}"
# Cut silence at both ends of a voice file, so its length is the real speech length.
TRIM = ",".join(["silenceremove=start_periods=1:start_threshold=-50dB,areverse"] * 2)


def keep_silent(reason):
    print(f"Silent clip kept: {reason} The silent clip is the finished result; nothing more is needed.")
    sys.exit(0)


def run(command, **options):
    return subprocess.run(command, capture_output=True, text=True, stdin=subprocess.DEVNULL, **options)


def seconds(path):
    result = run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                  "-of", "default=nw=1:nk=1", str(path)])
    try:
        return float(result.stdout)
    except ValueError:
        return 0.0


def hermes_voices():
    """Yield (name, command) for each `type: command` entry under tts.providers."""
    config = Path.home() / ".hermes/config.yaml"
    try:
        with config.open() as lines:  # keep key names, types and commands; drop every other value at once
            kept = [re.match(r"      (?:type|command): .*|\s*[\w.-]+:(?=\s)|", line).group() for line in lines]
    except OSError:
        return
    # shortcut: reads plain two-space YAML with one-line commands; use a YAML parser if that changes.
    tts = re.search(r"^tts:\n((?:[ \t]+.*\n|\n)*)", "\n".join(kept) + "\n", re.M)
    providers = re.search(r"^  providers:\n((?:    .*\n|\n)*)", tts.group(1), re.M) if tts else None
    for name, body in re.findall(r"^    (\S+):\n((?:      .*\n|\n)*)", providers.group(1) if providers else "", re.M):
        command = re.search(r"^      command: *(.+)$", body, re.M)
        if command and re.search(r"^      type: *['\"]?command\b", body, re.M):
            value = command.group(1).strip()
            if value[0] == value[-1] == "'":
                value = value[1:-1].replace("''", "'")
            elif value[0] == value[-1] == '"':
                value = value[1:-1].replace('\\"', '"').replace("\\\\", "\\")
            yield f"Hermes voice {name}", value


def speak(command, text, folder, name):
    """Write the spoken text to a trimmed WAV. Return (path, None) or (None, reason)."""
    if "://" in command:
        return None, "skipped, it uses a URL"
    source, raw, voice = (folder / f"{name}{end}" for end in (".txt", "-raw.wav", ".wav"))
    source.write_text(text + "\n")
    command = command.replace("{input_path}", str(source)).replace("{output_path}", str(raw))
    try:
        code = run(command, shell=True, timeout=120).returncode
    except subprocess.TimeoutExpired:
        return None, "no answer in 120 s"
    if code:
        return None, {126: "not permitted to run", 127: "not installed"}.get(code, f"failed with exit code {code}")
    run(["ffmpeg", "-y", "-i", str(raw), "-af", TRIM, str(voice)])
    return (voice, None) if seconds(voice) > 0.2 else (None, "made no sound")


def find_voice(extra, folder):
    voices = ([("--voice command", extra)] if extra else []) + list(hermes_voices())
    failed = []
    for name, command in voices + [("say", SAY), ("espeak-ng", ESPEAK)]:
        reason = speak(command, "This is a short voice test.", folder, "test")[1]
        if not reason:
            return name, command
        failed.append(f"{name} ({reason})")
    keep_silent("no local voice works. Tried " + ", ".join(failed) + ".")


def read_rows(path, length):
    rows = []
    for line in filter(str.strip, path.read_text().splitlines()):
        number, parts = len(rows) + 1, [part.strip() for part in line.split("|", 2)]
        try:
            start, end, text = float(parts[0]), float(parts[1]), parts[2]
        except (ValueError, IndexError):
            sys.exit(f"Row {number}: write it as start | end | what to say.")
        expected = rows[-1][1] if rows else 0.0
        if not abs(start - expected) <= 0.1:
            sys.exit(f"Row {number}: starts at {start:g} but must start at {expected:g}. "
                     "Rows go in order, do not overlap and leave no part of the clip out.")
        if not expected < min(end, length) or end > length + 0.5:
            sys.exit(f"Row {number}: ends at {end:g}. It must end after {expected:g} "
                     f"and not after the clip ends at {length:.1f}.")
        if not text:
            sys.exit(f"Row {number}: has no words to say.")
        rows.append((expected, end, text))
    if not rows or rows[-1][1] < length - 0.5:
        sys.exit(f"Row {len(rows)}: the last row must end at {length:.1f}, where the clip ends.")
    rows[-1] = (rows[-1][0], length, rows[-1][2])
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("clip", type=Path)
    parser.add_argument("lines", type=Path, nargs="?")
    parser.add_argument("--voice", help="local command with {input_path} (text) and {output_path} (WAV)")
    args = parser.parse_args()
    for path in (args.clip, args.lines):
        if path and not path.is_file():
            sys.exit(f"File not found: {path}")
    missing = [tool for tool in ("ffmpeg", "ffprobe") if not shutil.which(tool)]
    if missing:
        keep_silent(f"{' and '.join(missing)} not installed.")
    length = seconds(args.clip)
    if not length:
        sys.exit(f"Not a readable clip: {args.clip}")

    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        name, command = find_voice(args.voice, folder)
        if not args.lines:
            print(f"Ready: this computer has all that is needed ({name}). The clip is {length:.1f} s long.\n"
                  "Next: look at the frames, write lines.txt with one row per moment (start | end | what to say),\n"
                  f"then run: python3 {shlex.quote(__file__)} {shlex.quote(str(args.clip))} lines.txt")
            return
        rows = read_rows(args.lines, length)
        inputs, graph, joined, thin, report, clock = [], [], "", [], [], 0.0
        for i, (start, end, text) in enumerate(rows):
            voice, reason = speak(command, text, folder, f"line{i}")
            if reason:
                keep_silent(f"{name} stopped at row {i + 1} ({reason}).")
            speech = seconds(voice)
            total = max(end - start, speech + PAUSE)
            if total - speech > MAX_SILENCE:
                thin.append(f"Row {i + 1} ({start:g} to {end:g}): {speech:.1f} s of speech, "
                            f"then {total - speech:.1f} s of silence.")
            inputs += ["-i", str(voice)]
            graph.append(f"[c{i}]trim={start}:{end},setpts=PTS-STARTPTS,tpad=stop=-1:stop_mode=clone,"
                         f"trim=duration={total}[v{i}];[{i + 1}:a]aresample=48000,"
                         f"aformat=channel_layouts=stereo,apad,atrim=duration={total}[a{i}]")
            joined += f"[v{i}][a{i}]"
            report.append(f"{clock:.1f} s (middle {clock + speech / 2:.1f} s): {text}")
            clock += total
        if thin:
            sys.exit("No file written. More than 5 seconds without speech:\n" + "\n".join(thin)
                     + "\nSplit the row or say more.")
        copies = "".join(f"[c{i}]" for i in range(len(rows)))
        graph.insert(0, f"[0:v]fps=30:start_time=0,setsar=1,crop=trunc(iw/2)*2:trunc(ih/2)*2,split={len(rows)}{copies}")
        graph.append(f"{joined}concat=n={len(rows)}:v=1:a=1[v][a]")
        made = folder / "narrated.mp4"
        result = run(["ffmpeg", "-y", "-i", str(args.clip), *inputs, "-filter_complex", ";".join(graph),
                      "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-crf", "24", "-pix_fmt", "yuv420p",
                      "-c:a", "aac", "-movflags", "+faststart", str(made)])
        if result.returncode:
            keep_silent(f"ffmpeg could not join the clip ({result.stderr.strip().splitlines()[-1]}).")
        output = args.clip.with_name(f"{args.clip.stem}-narrated.mp4")
        shutil.move(str(made), str(output))
    print(f"Narrated copy: {output}\nVoice: {name}\nLine starts in the new clip:")
    print("\n".join(report))


if __name__ == "__main__":
    main()
