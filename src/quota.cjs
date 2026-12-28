'use strict';

// 只读取宿主公开的官方账号余额；无账号 UI、remote.account 或 locale 时不发起读取。
const ACCOUNT_PROVIDER = 'deepseek-account';
const BALANCE_LABEL = 'qmp.balance';
const BONUS_LABEL = 'qmp.bonus';
const DECIMAL = /^(-?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i;

function protocolError() {
  return new Error('account balance protocol');
}

// 与 Platform Web 的 big.js 输入兼容，拆成符号、有效数字和十进制位数，避免浮点误差。
function parseAmount(amount) {
  if (typeof amount !== 'string') throw protocolError();
  const match = DECIMAL.exec(amount);
  if (!match) throw protocolError();
  const fraction = match[3] === undefined ? (match[4] || '') : match[3];
  let digits = ((match[2] || '') + fraction).replace(/^0+/, '');
  if (digits === '') return { negative: false, digits: '', scale: 0 };
  const exponent = Number(match[5] || 0);
  if (!Number.isSafeInteger(exponent)) throw protocolError();
  let scale = fraction.length - exponent;
  const trimmed = digits.replace(/0+$/, '');
  scale -= digits.length - trimmed.length;
  if (!Number.isSafeInteger(scale)) throw protocolError();
  return { negative: match[1] === '-', digits: trimmed, scale };
}

// 官方 formatBalance：正数向零截到分，负数绝对值四舍五入到分，不足一分按一分方向展示。
function formatAmount(amount, symbol) {
  const { negative, digits, scale } = amount;
  if (digits === '') return symbol + '0.00';
  if (scale - 2 >= digits.length) return negative ? '-' + symbol + '0.01' : '<' + symbol + '0.01';
  const shift = 2 - scale;
  let cents;
  if (shift >= 0) {
    cents = BigInt(digits) * 10n ** BigInt(shift);
  } else {
    const drop = -shift;
    if (digits.length < drop) {
      cents = 0n;
    } else if (digits.length === drop) {
      cents = negative && digits[0] >= '5' ? 1n : 0n;
    } else {
      const kept = digits.slice(0, digits.length - drop);
      cents = BigInt(kept);
      if (negative && digits[digits.length - drop] >= '5') cents += 1n;
    }
  }
  const text = cents.toString().padStart(3, '0');
  const integer = text.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (negative ? '-' : '') + symbol + integer + '.' + text.slice(-2);
}

function readWallet(wallet) {
  if (!wallet || typeof wallet !== 'object') throw protocolError();
  const symbol = wallet.currency === 'CNY' ? '¥' : wallet.currency === 'USD' ? '$' : undefined;
  if (symbol === undefined) throw protocolError();
  return { symbol, amount: parseAmount(wallet.balance) };
}

function createQuotaReader(ctx) {
  return async function readQuota(providerId) {
    if (providerId !== ACCOUNT_PROVIDER) return [];
    if (!ctx || typeof ctx.get !== 'function') return [];
    const accountUi = ctx.get('accountUi');
    const locale = ctx.get('locale');
    const account = ctx.get('remote.account') ?? ctx.get('remote')?.account;
    if (!accountUi || typeof accountUi.clientMetadata !== 'function'
      || !account || typeof account.getBalance !== 'function'
      || !locale || typeof locale.getSnapshot !== 'function') return [];
    const snapshot = locale.getSnapshot();
    const active = snapshot && snapshot.active;
    if (typeof active !== 'string') return [];
    // 复用官方账号 UI 的客户端标识生成器；传输失败、未授权或协议异常都交给调用方处理。
    let metadata, result;
    try { metadata = accountUi.clientMetadata(active); }
    catch { throw new Error('account metadata'); }
    try { result = await account.getBalance(metadata); }
    catch { throw new Error('account transport'); }
    if (!result || result.ok !== true) throw new Error(result?.error?.code === 'remote-access/denied' ? 'account denied' : 'account transport');
    const balance = result.value;
    if (balance === null) return [];
    return walletRows(balance);
  };
}

function walletRows(balance) {
    if (!balance || typeof balance !== 'object') throw protocolError();
    if (balance.status === 'failed') throw new Error('account balance failed');
    if (balance.status !== 'ready' || !Array.isArray(balance.value) || !Array.isArray(balance.bonusWallets)) {
      throw protocolError();
    }
    const rows = [];
    for (const wallet of balance.value) {
      const { symbol, amount } = readWallet(wallet);
      rows.push({ label: BALANCE_LABEL, value: formatAmount(amount, symbol) });
    }
    for (const wallet of balance.bonusWallets) {
      const { symbol, amount } = readWallet(wallet);
      if (amount.digits !== '' && !amount.negative) {
        rows.push({ label: BONUS_LABEL, value: formatAmount(amount, symbol) });
      }
    }
    return rows;
}

module.exports = { createQuotaReader };
