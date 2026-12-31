declare module 'pako/dist/pako_deflate.min.js' {
  class Deflate {
    constructor(options: { raw: boolean; level: number })
    push(data: Uint8Array, finish: boolean): boolean
    result: Uint8Array
  }
  const pako: { Deflate: typeof Deflate }
  export default pako
}
