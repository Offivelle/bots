# Projects and git

A bot can work on a project that lives in a git repository (git is the tool most programmers use to keep versions of their files). The bot works on its own copy and its own branch, so it never changes your files directly. You review its work and merge it.

## How it works

When you point a bot at a project:

- The bot gets its **own worktree**: a separate working copy of the repository, made by git, in the app's own folder.
- It works on its **own branch**, named `offivelle/<bot id>`. If you use several projects (see [Several companies](companies-and-projects.html)), the branch name also holds that project's id, for example `offivelle-<id>/<bot id>`, so two projects' bots never share a branch.
- The bot makes focused changes, runs the tests and commits with clear messages. It is told never to push and never to touch other branches.
- **You review its branch and merge it.** Nothing changes on your own branch until you do.
- The bot also keeps a home folder (the company brief, the files you attach) next to its worktree.

## Point a bot at a project

1. Click the bot, then the pencil to edit it.
2. Open **What they can do**.
3. At **Works in**, choose **Another git repo…**.
4. Type the full path of the folder (for example `/Users/you/code/project`) and press **Use**.
5. To go back, choose **Its own folder**.

The folder must be a git repository. If it is not, the app says "… is not a git repository". The first time the bot works there, the app makes the worktree.

> **Tip:** Give an engineer bot the **Full (asks you first)** ability so it can run tests and commit. See [Abilities](abilities.html).

## Good to know

- The project must be on the computer the app runs on.
- Because the bot works on a branch, you can look at it with any git tool you like, and delete the branch to throw the work away.
