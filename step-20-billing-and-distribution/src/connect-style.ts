export const connectStyles = `
  :root {
    color-scheme: light;
    font-family: system-ui, sans-serif;
    line-height: 1.5;
    background: #edf4f1;
    --ink: #182927;
    --muted: #455c57;
    --surface: #fff;
    --soft: #f0f6f3;
    --accent: #125649;
    --accent-hover: #0b4036;
    --on-accent: #fff;
    --border: #c6d8d2;
    --field-border: #738b84;
    --error: #9b3029;
  }

  @media (prefers-color-scheme: dark) {
    :root {
      color-scheme: dark;
      background: #111d1b;
      --ink: #edf7f4;
      --muted: #b0c7c0;
      --surface: #1a2926;
      --soft: #223632;
      --accent: #9cdec9;
      --accent-hover: #c1eddf;
      --on-accent: #112b24;
      --border: #3a554e;
      --field-border: #8aa49c;
      --error: #ffb2aa;
    }
  }

  * { box-sizing: border-box; }
  body { margin: 0; color: var(--ink); }
  main { width: min(100%, 34rem); margin-inline: auto; padding: clamp(1rem, 6vw, 3rem) 1rem; }
  .brand { display: flex; align-items: center; gap: .65rem; margin-bottom: 1rem; font-weight: 750; }
  .brand-mark {
    display: grid;
    place-items: center;
    width: 2.1rem;
    height: 2.1rem;
    border-radius: .55rem;
    background: var(--accent);
    color: var(--on-accent);
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 1rem;
    padding: clamp(1rem, 5vw, 2rem);
  }
  .eyebrow { color: var(--accent); font-size: .8rem; font-weight: 750; letter-spacing: .03em; margin: 0 0 .4rem; }
  h1 { font-size: clamp(1.55rem, 5vw, 2rem); line-height: 1.2; margin: 0 0 .6rem; }
  p { margin: 0 0 1rem; }
  .muted, .hint { color: var(--muted); }
  .hint { display: block; font-size: .875rem; font-weight: 400; margin-top: .3rem; }
  form { display: grid; gap: 1rem; }
  .field { display: block; font-weight: 650; }
  [hidden] { display: none !important; }
  input, select, button { font: inherit; }
  input, select {
    display: block;
    width: 100%;
    min-height: 2.8rem;
    margin-top: .35rem;
    padding: .5rem .65rem;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--field-border);
    border-radius: .5rem;
  }
  button {
    width: 100%;
    min-height: 2.8rem;
    padding: .55rem .8rem;
    background: var(--accent);
    color: var(--on-accent);
    border: 1px solid var(--accent);
    border-radius: .5rem;
    font-weight: 700;
    cursor: pointer;
  }
  button:not(:disabled):hover { background: var(--accent-hover); }
  button.secondary { background: var(--surface); color: var(--accent); }
  button.secondary:not(:disabled):hover { background: var(--soft); }
  button:disabled { cursor: wait; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  .status { margin: 0; }
  .status[data-error] { color: var(--error); font-weight: 600; }
  .status:empty { margin-top: -1rem; }
  .access { background: var(--soft); padding: 1rem; margin: 0 0 1rem; border-radius: .65rem; }
  .access div + div { margin-top: .7rem; }
  dt { font-weight: 650; }
  dd { margin: .15rem 0 0; overflow-wrap: anywhere; }
  .footer { margin: 1rem 0 0; font-size: .875rem; }
`;
