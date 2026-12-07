const { requirePackProfile } = require('./_lib/authorization');
const { callAppsScript } = require('./_lib/appsScript');

module.exports = async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      // Visitantes recebem somente a estrutura pública dos blocos, nunca links ou perfis.
      const authorization = req.headers.authorization || '';
      if (!/^Bearer\s+.+$/i.test(authorization)) {
        const data = await callAppsScript({ action: 'get_data' });
        return res.status(200).json({
          status: 'success', hasData: data.hasData, revision: data.revision,
          blocks: buildPublicBlocks(data.blocks || []), links: {}, linkCounts: buildLinkCounts(data.links || {}),
          catalogPreview: buildCatalogPreview(data.blocks || [], data.links || {}), users: []
        });
      }
      const { profile, data } = await requirePackProfile(req, ['admin', 'active', 'on_hold', 'pending']);
      if (profile.role === 'pending') {
        return res.status(200).json({ status: 'success', hasData: true, revision: data.revision, user: safeProfile(profile), blocks: [], links: {}, users: [] });
      }
      if (profile.role === 'on_hold') {
        return res.status(200).json({ status: 'success', hasData: true, revision: data.revision, user: safeProfile(profile), blocks: [], links: {}, users: [] });
      }
      return res.status(200).json({
        status: 'success', hasData: data.hasData, revision: data.revision,
        user: safeProfile(profile),
        users: profile.role === 'admin' ? (data.users || []).map(safeProfile) : [],
        blocks: data.blocks || [], links: data.links || {}
      });
    }
    if (req.method === 'POST') {
      await requirePackProfile(req, ['admin']);
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      if (body.action !== 'save_all') return res.status(400).json({ status: 'error', message: 'Ação inválida.' });
      const result = await callAppsScript({ action: 'save_all', revision: Number(body.revision || 0), blocks: body.blocks, links: body.links });
      return res.status(200).json(result);
    }
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ status: 'error', message: 'Método não permitido.' });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ status: 'error', message: error.message || 'Erro interno.' });
  }
};

function sanitizePublicText(value, maxLength = 160) {
  return String(value == null ? '' : value)
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\bwww\.\S+/gi, '')
    .replace(/\b(?:chat\.)?whatsapp\.com\/\S*/gi, '')
    .replace(/\bwa\.me\/\S*/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function buildPublicBlocks(blocks) {
  return (Array.isArray(blocks) ? blocks : []).reduce((result, block) => {
    if (!block || !/^[a-zA-Z0-9_-]{1,80}$/.test(String(block.id || ''))) return result;
    const name = sanitizePublicText(block.name, 100);
    if (!name) return result;
    result.push({
      id: String(block.id),
      name,
      type: sanitizePublicText(block.type, 30),
      color: sanitizePublicText(block.color, 30)
    });
    return result;
  }, []);
}

function buildLinkCounts(links) {
  const counts = {};
  for (const [blockId, block] of Object.entries(links || {})) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(String(blockId))) continue;
    const stateCount = Array.isArray(block?.stateItems)
      ? block.stateItems.filter(item => item && item.type !== 'title').length : 0;
    const cityCount = Array.isArray(block?.cities)
      ? block.cities.reduce((total, city) => total + (Array.isArray(city?.items)
        ? city.items.filter(item => item && item.type !== 'title').length : 0), 0) : 0;
    counts[blockId] = stateCount + cityCount;
  }
  return counts;
}

function buildCatalogPreview(blocks, links) {
  const preview = {};
  for (const block of Array.isArray(blocks) ? blocks : []) {
    if (!block || !/^[a-zA-Z0-9_-]{1,80}$/.test(String(block.id || ''))) continue;
    const source = links && links[block.id] ? links[block.id] : {};
    let linkNumber = 0;
    const cleanItems = (items) => (Array.isArray(items) ? items : []).reduce((result, item) => {
      if (!item || item.type === 'title') {
        if (item && item.type === 'title') {
          const title = sanitizePublicText(item.text, 160);
          if (title) result.push({ type: 'title', text: title });
        }
        return result;
      }
      // O renderizador do catálogo trata todo item que não seja título como link.
      // Mantemos a mesma regra para suportar registros antigos sem type='link'.
      if (item.type !== 'title') {
        linkNumber += 1;
        result.push({ type: 'link', label: sanitizePublicText(item.label, 160) || `Grupo ${linkNumber}` });
      }
      return result;
    }, []);
    preview[block.id] = {
      stateItems: cleanItems(source.stateItems),
      cities: (Array.isArray(source.cities) ? source.cities : []).map((city, index) => ({
        id: String(city && city.id != null ? city.id : `guest-city-${index}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || `guest-city-${index}`,
        name: sanitizePublicText(city && city.name || 'Cidade', 100) || 'Cidade',
        items: cleanItems(city && city.items)
      }))
    };
  }
  return preview;
}

function safeProfile(user) {
  const {
    password, cpfHash, cpfEncrypted, cpfVerifiedAt, cpfNoticeAcceptedAt, cpfNoticeVersion,
    ...safe
  } = user || {};
  return safe;
}
