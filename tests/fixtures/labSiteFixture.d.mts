export declare const MARKUP: string;
export declare const PNG: Buffer;
export declare const WEB_TYPES: Set<string>;
export declare function listFiles(dir: string): string[];
/** Makes a made-up Lab in a temp folder and returns its path. */
export declare function labSiteFixture(options?: { look?: string; frontLayout?: string }): string;
