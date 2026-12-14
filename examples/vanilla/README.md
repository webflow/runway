# Loop Studio

A studio site that scrolls forever without hijacking the browser: plain DOM,
one coordinate, and a footer that is the hero. The vanilla example for `runway-scroll`.

    pnpm install      # from the repository root
    pnpm build        # the library, once
    pnpm --dir examples/vanilla dev

`pnpm --dir examples/vanilla bundle` builds it into one file, `loop-demo.html`,
that opens from disk. The scrubreel demo site serves that file at `/vanilla/`.

The browser scrolls an empty runway four laps tall, and the library draws the
page: it is given `document.body`, pins it to the screen, and scrolls it to the
offset folded onto one lap. So the markup is an ordinary page in flow, with no
stage around it and no transform on it, and the things a moved page cannot
have simply work: the nav is `fixed`, the label over the work is `sticky`, and
the browser can find, focus and jump to anything in it. A lap is what the body
scrolls, pixel for pixel. The hero is cloned once after the last section, into
a seam exactly one screen tall, so the lap ends on the frame it began on, and a
block enters when the coordinate brings it into view. Nothing is observed. The
panel in the corner is `@webflow/runway-scroll/probe`.
