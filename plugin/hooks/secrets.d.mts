// Types for secrets.mjs.
export declare const MASK: string
export declare const SECRET_PATTERNS: readonly { name: string; re: RegExp }[]
export declare function isCredentialFile(name: string): boolean
export declare function findSecrets(text: string): { name: string; index: number }[]
export declare function redact(text: string): string
