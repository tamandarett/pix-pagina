// ==================== VALIDAÇÃO DO CÓDIGO PIX ====================
// Mesma lógica no Gerador (painel/pix/index.html) e na página de pagamento
// (pix-pagina/app.js). Retorna { ok: true } ou { ok: false, motivo } onde
// motivo é 'invalido' (CRC, campo 26 ou valor) ou 'beneficiario' (só o nome).
function parseCampos(codigo) {
  const campos = {};
  let i = 0;
  while (i + 4 <= codigo.length) {
    const id = codigo.substring(i, i + 2);
    const len = parseInt(codigo.substring(i + 2, i + 4), 10);
    if (isNaN(len) || len < 0 || i + 4 + len > codigo.length) return null;
    campos[id] = { valor: codigo.substring(i + 4, i + 4 + len), inicio: i };
    i += 4 + len;
  }
  return campos;
}

function crc16(str) {
  let crc = 0xFFFF;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
    crc &= 0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function validarCodigoPix(codigo) {
  if (!codigo || typeof codigo !== 'string' || !codigo.startsWith('000201')) {
    return { ok: false, motivo: 'invalido' };
  }
  const campos = parseCampos(codigo);
  if (!campos || !campos['63']) return { ok: false, motivo: 'invalido' };
  // O CRC (campo 63) deve ser o último campo, com 4 caracteres hexadecimais.
  if (campos['63'].inicio + 8 !== codigo.length) return { ok: false, motivo: 'invalido' };
  if (!/^[0-9A-Fa-f]{4}$/.test(campos['63'].valor)) return { ok: false, motivo: 'invalido' };
  // 1. CRC16 sobre o payload até "6304" inclusive.
  const prefixo = codigo.substring(0, campos['63'].inicio + 4);
  if (crc16(prefixo) !== campos['63'].valor.toUpperCase()) {
    return { ok: false, motivo: 'invalido' };
  }
  // 2. Campo 26: GUI exata + URL Bradesco com UUID no formato /qr/v2/<uuid>.
  const f26 = campos['26'] ? campos['26'].valor : null;
  if (!f26) return { ok: false, motivo: 'invalido' };
  const sub26 = parseCampos(f26);
  if (!sub26) return { ok: false, motivo: 'invalido' };
  const gui = sub26['00'] ? sub26['00'].valor : '';
  const url = sub26['25'] ? sub26['25'].valor : '';
  if (gui.toLowerCase() !== 'br.gov.bcb.pix') return { ok: false, motivo: 'invalido' };
  if (!/^qrpix\.bradesco\.com\.br\/qr\/v2\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(url)) {
    return { ok: false, motivo: 'invalido' };
  }
  // 4. Campo 54: valor presente e maior que zero.
  const valor = campos['54'] ? parseFloat(campos['54'].valor) : NaN;
  if (isNaN(valor) || valor <= 0) return { ok: false, motivo: 'invalido' };
  // 3. Campo 59: nome normalizado (maiúsculas, sem espaços) de uma das lojas.
  const nomeBruto = campos['59'] ? campos['59'].valor : '';
  const nomeNorm = nomeBruto.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (nomeNorm.indexOf('TAMANDARETINTAS') !== 0 && nomeNorm.indexOf('MARQUIVENTURINI') !== 0) {
    return { ok: false, motivo: 'beneficiario' };
  }
  return { ok: true };
}


// ==================== UTILITÁRIOS ====================
function extrairCampo(codigo, tag) {
  let i = 0;
  while (i < codigo.length) {
    const id = codigo.substring(i, i + 2);
    const len = parseInt(codigo.substring(i + 2, i + 4), 10);
    if (isNaN(len)) break;
    const valor = codigo.substring(i + 4, i + 4 + len);
    if (id === tag) return valor;
    i += 4 + len;
  }
  return null;
}

function extrairValor(codigo) {
  const v = extrairCampo(codigo, '54');
  if (v !== null) {
    const num = parseFloat(v);
    if (!isNaN(num)) return num.toFixed(2);
  }
  return null;
}

function formatarNome(nomeBruto) {
  if (!nomeBruto) return 'Beneficiário não informado';
  const palavras = nomeBruto.toLowerCase().split(' ');
  const capitalizadas = palavras.map(palavra => {
    if (palavra.length <= 2 && !['é','á','í','ó','ú'].some(v => palavra.includes(v))) {
      return palavra;
    }
    return palavra.charAt(0).toUpperCase() + palavra.slice(1);
  });
  let nome = capitalizadas.join(' ');
  nome = nome.replace(/\bTamandare\b/gi, 'Tamandaré');
  return nome;
}

// ==================== LÓGICA PRINCIPAL ====================
const urlParams = new URLSearchParams(window.location.search);
const codigoPixBruto = urlParams.get('codigo');
let codigoPix = '';
let erroDecodificacao = false;
try {
  codigoPix = decodeURIComponent(codigoPixBruto || '').trim();
} catch (e) {
  erroDecodificacao = true;
}

const erroDiv = document.getElementById('mensagem-erro');
const avisoBeneficiarioDiv = document.getElementById('aviso-beneficiario');
const botaoCopiar = document.getElementById('btnCopiar');
const colunaQR = document.getElementById('coluna-qr');

function mostrarErroCodigoInvalido() {
  erroDiv.style.display = 'block';
  document.getElementById('bloco-conteudo').style.display = 'none';
}

if (erroDecodificacao || !codigoPix) {
  mostrarErroCodigoInvalido();
} else {
  const validacao = validarCodigoPix(codigoPix);
  if (!validacao.ok && validacao.motivo === 'invalido') {
    mostrarErroCodigoInvalido();
  } else {
    // 1. Extrai o nome do recebedor (campo 59)
    const nomeBruto = extrairCampo(codigoPix, '59');
    const nomeNorm = (nomeBruto || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

    // 2. Verifica se o nome corresponde a uma das suas empresas
    const isTamandare = nomeNorm.indexOf('TAMANDARETINTAS') === 0;
    const isMarqui = nomeNorm.indexOf('MARQUIVENTURINI') === 0;

    // 3. Define o nome a ser exibido (bonitinho)
    let nomeExibicao;
    if (isTamandare) {
      nomeExibicao = 'Tamandaré Tintas de Indaiatuba LTDA';
    } else if (isMarqui) {
      nomeExibicao = 'Marqui & Venturini Comércio';
    } else {
      nomeExibicao = formatarNome(nomeBruto);
    }
    document.getElementById('beneficiario').textContent = nomeExibicao;

    // 4. Extrai e exibe o valor
    const valor = extrairValor(codigoPix);
    document.getElementById('valor').textContent = valor ? `R$ ${valor.replace('.', ',')}` : 'Não identificado';

    // 5. Se o beneficiário for inválido, exibe aviso discreto, desabilita botão e NÃO gera QR Code
    if (!validacao.ok && validacao.motivo === 'beneficiario') {
      avisoBeneficiarioDiv.style.display = 'block';
      botaoCopiar.disabled = true;
      botaoCopiar.style.opacity = '0.5';
      botaoCopiar.style.cursor = 'not-allowed';
      // Não gera o QR Code (coluna permanece vazia)
      colunaQR.style.display = 'none'; // esconde completamente
    } else {
      // Gera QR Code normalmente
      if (typeof QRCode !== 'undefined') {
        QRCode.toCanvas(document.getElementById('qrcode'), codigoPix, { width: 200, margin: 2 });
      }
    }
  }
}

// ==================== FUNÇÕES DOS BOTÕES ====================
function toggleQR() {
  const col = document.getElementById('coluna-qr');
  // Se a coluna estiver oculta por segurança (beneficiário inválido), não faz nada
  if (col.style.display === 'none') return;
  col.style.display = (col.style.display === 'flex' || col.style.display === 'block') ? 'none' : 'flex';
}

function copiarPix() {
  if (botaoCopiar.disabled) return;
  navigator.clipboard.writeText(codigoPix).then(() => {
    botaoCopiar.textContent = 'Copiado!';
    botaoCopiar.style.backgroundColor = '#2F855A';
    setTimeout(() => {
      botaoCopiar.textContent = 'Copiar Código Pix';
      botaoCopiar.style.backgroundColor = '';
    }, 2000);
  });
}

botaoCopiar.addEventListener('click', copiarPix);
document.getElementById('btnGaveta').addEventListener('click', toggleQR);
