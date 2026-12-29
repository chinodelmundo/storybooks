# Storybooks

Animated picture books where you choose what happens next.
Open `index.html` for the library page.

## Publishing on GitHub Pages

1. Upload everything in this folder to a GitHub repository, keeping the folders as they are.
2. In the repository, go to **Settings → Pages**, choose **Deploy from a branch**,
   pick your branch (usually `main`) and the `/ (root)` folder, and save.
3. After a minute the site is live at `https://<your-user>.github.io/<repository-name>/`.

## Adding stories

- Put each story's `.html` file in a folder next to `index.html`
  (one folder per series, like `fox-storybook/`). Give it a link back to the
  homepage, `href="../index.html"`, like the Library button in the Pip stories.
- Add the story to the `LIBRARY` list near the bottom of `index.html` to give it
  a description and a place in the order. On GitHub Pages, stories you haven't
  listed yet still appear on their own.
- Covers live in `<folder>/covers/<story-file-name>.jpg` (16:9).
  `node tools/make-covers.mjs` creates one for every story that has none, or
  `node tools/make-covers.mjs dino-storybook` for just that folder
  (needs Node 22+ and Chrome or Edge).
