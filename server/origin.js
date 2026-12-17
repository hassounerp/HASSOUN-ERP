'use strict';

function isAllowedOrigin(origin, requestOrigin, appOrigin, production) {
  if (production && !origin) return false;
  if (!origin) return true;
  return origin === appOrigin || origin === requestOrigin;
}

module.exports = { isAllowedOrigin };
