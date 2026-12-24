# Verification Gate: Narrated Clip

By default, every video kept for the owner gets a narrated copy. The caller makes it itself when it runs on a strong model such as Opus. Only otherwise does it start an agent, and then it names a strong model for that agent, because a helper can have a weaker default model. The report is already final: do not change it or its verdict. The copy explains the clip; it is not evidence.

The one exception: no local voice or no ffmpeg. Then the silent clip is the result. Install nothing and use no online voice.

1. **Watch the clip and pick the key moments.** Look at a frame every 2 seconds, in a temp folder:

   ```sh
   ffmpeg -v error -i after.mp4 -vf "fps=1/2:round=up,scale=400:-1,tile=4x2" "$TMP_FOLDER/sheet-%d.png"
   ```

   Each sheet has 8 frames, left to right: 0 to 14 s, then 16 to 30 s, and so on.

2. **Write one short plain line for each moment:** what is on screen and why it matters. When a value or screen changes between two frames, first look at that part at 4 frames a second (`-ss START -t LENGTH`, `fps=4`) to see what caused it: a tap, typing, or the app itself. Name that cause, or say only what changed. Leave out secrets and personal data. Put the lines in `lines.txt` in the temp folder, as `start | end | what to say`, in seconds:

   ```text
   0 | 6 | The new note is saved. It is at the top of the list.
   6 | 11.5 | Now the page loads again. The note should still be there.
   ```

   Rows go in order and cover the whole clip. Start a new row when the picture changes, and at least about every 8 seconds.

3. **Run the script.** It speaks the lines with a voice already on the computer, freezes the picture when a line needs more time, and joins the parts:

   ```sh
   python3 <this skill's folder>/scripts/narrate.py after.mp4 lines.txt
   ```

   It writes `after-narrated.mp4` beside the clip and never changes the original. If it names a row, fix that row and run it again. If it prints `Silent clip kept:`, give the owner the silent clip and that line, and stop.

4. **Check each line against the screen.** The script prints the middle time of each line. Take the frame of the new clip at each middle time and compare it with the words. Fix what does not match and run the script again. If a line still does not match, delete the narrated copy and hand over the silent clip.

Keep only the original and the `-narrated.mp4` copy in the evidence directory.
