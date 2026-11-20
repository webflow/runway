<!-- BEGIN:runway-scroll-agent-rules -->

## The loop

This site loops with runway-scroll. Before changing how a page scrolls or adding a loop, read
`node_modules/@webflow/runway-scroll/skills/runway-scroll/SKILL.md` and follow it. The page's place is `t`,
never `scrollY`, which is the runway's offset; the lap ends on a copy of its first screen, so the
seam is a cut; and a loop inside the page stays behind a gate.

<!-- END:runway-scroll-agent-rules -->
