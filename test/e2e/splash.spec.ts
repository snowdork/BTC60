import { expect, test } from './fixtures';

test('splash shows the trademark, sky coins, and short plus long intervals', async ({ page }) => {
  await page.goto('/welcome.html');
  await expect(page).toHaveURL(/\/welcome\.html$/);
  await expect(page.locator('.welcome-brand-lockup .welcome-hero-mark')).toBeVisible();
  await expect(page.locator('.welcome-brand-lockup .welcome-hero-word .sr-only')).toHaveText('Predict 60');
  await expect(page.locator('.p60-mark')).toHaveCount(1);
  await expect(page.locator('.welcome-nav .brand')).toHaveCount(0);
  await expect(page.getByText(/prediction master class/i)).toHaveCount(0);
  await expect(page.locator('.welcome-sky-coins .sky-coin')).toHaveCount(14);
  await expect(page.locator('.welcome-sky-coins .sky-spark')).toHaveCount(14);
  await expect(page.locator('.welcome-sky-coins .dot-up').first()).toBeAttached();
  await expect(page.locator('.welcome-sky-coins .dot-down').first()).toBeAttached();
  for (const minutes of [5, 15, 30, 60]) {
    const chip = page.locator(`.metal-durations li[data-mins="${minutes}"]`);
    await expect(chip).toBeVisible();
    await expect(chip.locator('.metal-duration-unit')).toHaveText('M');
    await expect(chip.locator('.metal-duration-label')).toHaveText('Minutes');
    await expect(chip.locator('.interval-spark')).toBeVisible();
  }
  for (const minutes of [240, 720, 1440]) {
    const chip = page.locator(`.metal-durations li[data-mins="${minutes}"]`);
    await expect(chip).toBeVisible();
    await expect(chip.locator('.metal-duration-unit')).toHaveText('H');
    await expect(chip.locator('.metal-duration-label')).toHaveText('Hours');
    await expect(chip.locator('.interval-spark')).toBeVisible();
  }
  await expect(page.locator('.metal-durations .dot-up').first()).toBeVisible();
  await expect(page.locator('.metal-durations .dot-down').first()).toBeVisible();
  await expect(page.locator('.metal-stage-caption')).toContainText('4h');
  await expect(page.locator('.metal-stage-caption')).toContainText('12h');
  await expect(page.locator('.metal-stage-caption')).toContainText('24h');
});

test('login and signup reuse the splash cloud backdrop', async ({ page }) => {
  for (const path of ['/login.html', '/signup.html']) {
    await page.goto(path);
    await expect(page.locator('body')).toHaveClass(/island-auth-page/);
    const background = await page.locator('body').evaluate((body) => {
      const before = getComputedStyle(body, '::before').getPropertyValue('background-image');
      return before;
    });
    expect(background).toContain('prediction-master-splash.webp');
  }
});

test('signed-out splash login CTA opens the shared auth surface', async ({ page }) => {
  await page.goto('/welcome.html');
  await page.getByRole('link', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(/\/login\.html$/);
  await expect(page.getByRole('heading', { name: 'Welcome back', exact: true })).toBeVisible();
  await expect(page.locator('body')).toHaveClass(/island-auth-page/);
});

test('splash omits contest and den links, and the den stays signed-out protected', async ({ page }) => {
  await page.goto('/welcome.html');
  await expect(page.getByRole('link', { name: 'Contests & winners', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Prediction-Den', exact: true })).toHaveCount(0);
  await page.goto('/prediction-den.html');
  await expect(page).toHaveURL(/\/welcome\.html$/);
});
