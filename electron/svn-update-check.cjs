const sax = require('sax');

function parseSvnStatus(xml) {
  let available = false;
  let cleanupRequired = false;
  let incomplete = false;
  let statusSeen = false;
  let statusClosed = false;
  let entryPath = '';
  const changes = [];
  const parser = sax.parser(true);
  parser.onopentag = ({ name, attributes }) => {
    if (name === 'status') statusSeen = true;
    if (name === 'entry') entryPath = String(attributes.path || '');
    if (name === 'wc-status' && attributes['wc-locked'] === 'true') cleanupRequired = true;
    if (name === 'wc-status' && attributes.item === 'incomplete') incomplete = true;
    if (name === 'repos-status' && [attributes.item, attributes.props].some((state) => state && !['none', 'normal', 'unversioned', 'ignored'].includes(state))) {
      available = true;
      if (entryPath && changes.length < 8) changes.push(entryPath);
    }
  };
  parser.onclosetag = (name) => { if (name === 'status') statusClosed = true; };
  parser.write(String(xml || '')).close();
  if (!statusSeen || !statusClosed) throw new Error('SVN 状态输出无效');
  return { available, cleanupRequired, incomplete, changes };
}

function needsSvnCleanup(message) {
  return /E155004|E155009|E155037|working copy (?:is )?locked|previous operation has not finished|run ['"]?cleanup/i.test(String(message || ''));
}

function hasRemoteChanges(output) {
  return /^\s*</.test(String(output || '')) ? parseSvnStatus(output).available : /^.{8}\*/m.test(String(output || ''));
}

module.exports = { hasRemoteChanges, parseSvnStatus, needsSvnCleanup };
