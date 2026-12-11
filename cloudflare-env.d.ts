declare module '*.md?raw' {
  const text: string;
  export default text;
}

declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
  }
}
