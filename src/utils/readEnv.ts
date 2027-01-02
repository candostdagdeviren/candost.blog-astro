// import.meta.env covers .env files loaded by Vite; process.env covers CI and
// Netlify build environment variables.
export const readEnv = (name: keyof ImportMetaEnv): string | undefined => {
  const fromVite = import.meta.env?.[name];
  const fromNode = typeof process !== "undefined" ? process.env?.[name] : undefined;
  return fromVite || fromNode || undefined;
};
