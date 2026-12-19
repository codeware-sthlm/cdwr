# How the agent queue works

How an idea becomes a live change without you at the keyboard, in five steps.

![Five windows in a row: idea, plan, code, review and live; the plan and the review are outlined with a check, the two steps where you can step in](how-it-works.svg)

The agent queue is a set of Claude sessions that work your Linear tickets. You decide what gets done and when to stop it. The queue does the rest, and asks in the ticket when it needs you. The two outlined steps in the drawing are where you can step in.

## 1. Idea

You write a ticket in Linear: what is wrong or what you want, in your own words. When it is ready to be worked, you give it the `agent:ready` label. Only you start new work.

## 2. Plan

The queue reads the ticket and the code, then writes a plan into the ticket: the decisions it made, and a table with one row per step.

Most plans approve themselves. The queue posts that the plan is approved, and you reply to stop it. When the ticket asks you first, or the plan needs an answer only you have, it asks in the ticket instead, with numbered options and the one it recommends. It moves on to other work until you answer.

## 3. Code

A session takes the plan and works it step by step, in its own copy of the code, so tickets never disturb each other. Each step is one commit, and the ticket's table is updated as steps land.

When the last step is done, the session runs the tests and a code review of its own changes. Then it opens a pull request (PR) on GitHub.

## 4. Review

The PR goes through three checks before anyone needs to look:

1. GitHub Copilot reviews it, and the queue fixes what Copilot is right about.
2. The test suite runs on GitHub.
3. When the change touches an app, the queue deploys a preview of it, so it can be tried before it goes live.

The queue then posts that the PR is ready. Most PRs merge on their own from here, once the checks pass. A PR that touches something sensitive, such as the queue's own permissions, waits for you to approve it. A comment from you on the ticket also keeps the merge for you.

## 5. Live

The merge deploys the change to production, and the queue reads how the deploy went. When it merged the PR on its own, it also checks that the apps answer. When one doesn't, it opens a PR that takes the change back out.

Anything only you can do after the merge, such as a step in a logged-in browser, is listed in the ticket as a hand-off. The ticket stays open on the desk until each one is done.

## Where to follow it

- **Linear** holds every ticket's plan, its progress and every question to you.
- **The CDWR Desk** shows what waits on you, on the Mac and on your phone.
- **Slack** gets a short notice when something needs you.

How the machines and services behind this fit together is on the [technical map](MAP.md).
