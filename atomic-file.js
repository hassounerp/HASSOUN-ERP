'use strict';

const fs = require('node:fs');

function atomicWriteFile(file, data, options = {}) {
  if (typeof file !== 'string' || !file) throw new TypeError('file_path_required');
  const io = options.fsImpl || fs;
  const temporary = file + '.tmp';
  const backup = file + '.old';
  const writeOptions = {};
  if (options.encoding) writeOptions.encoding = options.encoding;
  if (options.mode !== undefined) writeOptions.mode = options.mode;

  // Recover an interrupted replacement before starting another one.
  if (!io.existsSync(file) && io.existsSync(backup)) io.renameSync(backup, file);

  try {
    io.writeFileSync(temporary, data, writeOptions);
    if (io.existsSync(file)) {
      if (io.existsSync(backup)) io.unlinkSync(backup);
      io.renameSync(file, backup);
    }
    try {
      io.renameSync(temporary, file);
    } catch (error) {
      if (!io.existsSync(file) && io.existsSync(backup)) io.renameSync(backup, file);
      throw error;
    }
    if (io.existsSync(backup)) io.unlinkSync(backup);
  } catch (error) {
    try { if (io.existsSync(temporary)) io.unlinkSync(temporary); } catch (_) {}
    throw error;
  }
}

module.exports = atomicWriteFile;
