# Demo video script (about 3 minutes)

The rules need a human speaker. Read this in your own voice. Don't use an AI voiceover, it disqualifies the entry. Speak naturally; the lines are a guide, not a script you must read word for word.

## Before you record

- Open the stage on your laptop at 1920x1080: `https://<vercel-url>/stage/<code>`, seed **snack-catcher**.
- Join from your phone with the QR code. Ask two or three friends to join too, or run the crowd simulator (`npx tsx scripts/crowd.ts --url https://<vercel-url> --code <code> --viewers 8 --minutes 5`) so the queue has votes. Say in the video that some viewers are simulated if you use it.
- Have one Nexus session clip ready (code streaming in Claude Code with the Nexus status line visible) and the output of `nexus claude usage`.
- Record with OBS or QuickTime, mic close to you.

## Part 1. The problem (0:00 to 0:25)

> Hi, I'm Himanshu. Every stream, meetup and product call has the same feature-voting ritual. People suggest ideas, you count votes in a spreadsheet, and nobody sees anything built for days. The audience loses interest.
>
> So I built Crowd Ship. The audience votes, and Fireworks Nexus ships the winning feature into a live app in seconds, while everyone watches.

## Part 2. Walkthrough and how I used Nexus (0:25 to 1:10)

Show the stage, then the Nexus clip.

> This is the stage. On the left is the live app the crowd is building. Right now it's a tiny snack-catching game. Viewers scan this QR code, suggest features and upvote each other's.
>
> Every idea goes through a gate, a Nexus Auto call that rejects unsafe ideas and merges duplicates. When I hit Ship, the top idea runs through plan, build, check and a canary run in a sandbox. If the build breaks, a repair turn fixes it, and if that fails the live app stays on the last good version. It never goes down.
>
> I used Nexus in two ways. First, I built the whole app with Claude Code through Nexus with Nexus Auto, five sessions from an empty repo. Here's one of them, and here's my usage: [show `nexus claude usage`].
>
> Second, Crowd Ship itself runs on Nexus Auto. Every ship is a few model turns, and Auto picks a model for each one. This Nexus Receipt shows exactly which model served each turn and how fast.

## Part 3. Live demo (1:10 to 2:30)

Do it for real on screen.

1. On your phone, type a feature, for example: **"Golden snacks worth 5 points that fall faster"**. Show it passing the gate on the stage.
2. Upvote it from another phone, or let the simulated viewers push it up.
3. Press **Ship**. Talk over the stream:

> Watch the code stream in. That's the build turn on Fireworks, look at the tokens per second. Now it checks the file, runs it in a hidden sandbox for two seconds, and... it's live.

4. Play the game for a few seconds to show the golden snacks.
5. Point at the Nexus Receipt:

> Idea to live in [read the number] seconds. The plan turn went to [model], the build to [model].

6. Open the Time Machine, click an old version, then go back to live.
7. Optional, if the moment allows: turn on Auto-ship and let two more crowd ideas ship.

## Part 4. Favorite Nexus feature (2:30 to 3:00)

> My favorite feature about Fireworks Nexus is Nexus Auto. I never chose a model. Quick turns like the gate get a small fast model, and the big build turn gets a stronger one, and the response tells me which one served it. In Crowd Ship that's what makes "idea to live" take seconds instead of minutes, and you can see it right there in the receipt.
>
> That's Crowd Ship. The audience votes, Nexus ships. Thanks for watching.

Fill in the real model names and seconds from the receipt you see. Don't guess them.
