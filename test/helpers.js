'use strict';

// Shared bits for the inline-page specs.
const HEAD =
  '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<style>*{box-sizing:border-box} body{margin:0;font:16px/1.5 sans-serif}</style>';
const TALL = '<div style="height:2000px">tall content</div>';

const failing = (res) => Object.keys(res.results).filter((k) => res.results[k].length);
const labels = (list) => (list || []).map((o) => o.label);

module.exports = { HEAD, TALL, failing, labels };
