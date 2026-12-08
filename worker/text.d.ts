// Wrangler bundles .yml files as text (see the rules in wrangler.toml).
declare module '*.yml' {
  const text: string;
  export default text;
}
