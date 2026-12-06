// A CommonJS consumer: require-style imports from every entry point.
import lg = require('layout-guards');
import pw = require('layout-guards/playwright');
import cy = require('layout-guards/cypress');

const results: lg.LayoutResults = {};
const n: number = lg.countOffenders(results) + pw.countOffenders(results);
const all: lg.Offender[] = pw.offendersOf(results);
const names: string[] = lg.CHECKS.concat(pw.CHECKS);
const text: string = lg.formatReport(results) + pw.formatReport(results) + cy.formatReport(results);
const fns = [lg.runLayoutGuards, pw.checkLayout, pw.expectLayoutGuards, pw.layoutMatrix, cy.registerCheckLayout, cy.runLayoutGuards];
const widths: number[] = pw.DEFAULT_VIEWPORTS;
export { n, all, names, text, fns, widths };
