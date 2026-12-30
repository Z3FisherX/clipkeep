export async function readPreview(page, input) {
  await page.getByLabel('视频链接', { exact: true }).fill(input);
  await page.getByRole('button', { name: '预览选项', exact: true }).click();
  const preview = page.locator('.video-preview');
  await preview.waitFor();
  return preview;
}

export async function startDownload(page) {
  const preview = page.locator('.video-preview');
  await preview.getByRole('button', { name: '关闭预览', exact: true }).click({ trial: true });
  const quality = preview.getByLabel('清晰度', { exact: true });
  if (await quality.isEnabled() && await quality.inputValue() === '') {
    const value = await quality.locator('option').evaluateAll(options => options.find(option => option.value)?.value);
    if (value) await quality.selectOption(value);
  }
  const original = preview.getByRole('checkbox', { name: /确认使用原始画质/ });
  if (await quality.isEnabled() && (await quality.locator('option:checked').innerText()).includes('原始画质')) await original.check();
  const before = await page.evaluate(async () => (await window.desktop.snapshot()).value.job?.id);
  await preview.getByRole('button', { name: '开始下载', exact: true }).click();
  let confirmed = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    const duplicate = page.locator('.read-recovery').getByRole('button', { name: '仍然下载', exact: true });
    if (!confirmed && await duplicate.isVisible()) {
      await duplicate.click();
      confirmed = true;
    }
    const job = await page.evaluate(async () => (await window.desktop.snapshot()).value.job);
    if (job && job.id !== before && ['running', 'done', 'failed', 'awaitingInput'].includes(job.status)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Download start did not produce a new task');
}
