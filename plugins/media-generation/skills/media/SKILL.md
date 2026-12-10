---
name: media
description: Create or edit images and generate videos with the media-generation plugin's generate_image and generate_video tools. Use when the user asks to draw, design, render, edit or animate something.
---

# Image and video generation

The tools belong to the `media-generation` plugin. Reach them through the
`mcp` tool with `server: "media-generation"`:

- `action: "search"` with an empty query lists them with their schemas.
- `action: "call"`, `tool: "generate_image"` creates an image from `prompt`,
  or edits the workspace files in `images` (1–16) the way `prompt` says.
- `action: "call"`, `tool: "generate_video"` creates a Veo clip.
  `first_frame` animates an image, `first_frame` + `last_frame` interpolate,
  `reference_images` (up to 3) keep a subject, and `extend_video` continues
  a clip from the URI an earlier call returned.

Both save the file in the session's workspace and return `![alt](file)`
Markdown. Put that line in your reply exactly as returned, so the user sees
the image or video inline.

When a call returns `Error: …`:

- **not configured / provider not supported**: the model is set in Settings →
  Plugins → media-generation as `provider:name` (image providers: `openai`,
  `codex`, `googlegenai`; video: `googlegenai`). Tell the user what to set.
- **no API key / not signed in**: the plugin uses the key or ChatGPT sign-in
  the user saved under Settings → Models. Relay the message; don't ask for the
  key in chat.
- Anything else: relay it, and retry only when a changed prompt or option
  could help.

Pick options only when the user asks for them (size, aspect ratio, format,
resolution, duration); the plugin settings hold the defaults.
