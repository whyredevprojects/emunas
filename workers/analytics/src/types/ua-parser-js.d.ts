/**
 * Types for the part of ua-parser-js 1.x (it ships none) that ../ua.ts uses. tsconfig `paths`
 * maps the module name here.
 */
export interface UAResult {
  browser: { name?: string; version?: string; major?: string };
  engine: { name?: string; version?: string };
  os: { name?: string; version?: string };
  device: { type?: string; model?: string; vendor?: string };
}
declare class UAParser {
  constructor(ua?: string);
  getResult(): UAResult;
}
/** The package's CommonJS export is the constructor itself (default import works in every bundler). */
export default UAParser;
