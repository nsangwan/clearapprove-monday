export const retention = "We keep anonymous run counts and check results for 30 days to improve ClearApprove.";

export const feedback = `<details class="price-feedback">
  <summary>Need a lower price? Tell us what's fair.</summary>
  <form method="post" action="/api/price-feedback">
    <label>Fair price<input name="targetPrice" placeholder="$15 per month" required maxlength="120" pattern=".*\\S.*"></label>
    <label>Email<input name="email" type="email" autocomplete="email" required maxlength="254"></label>
    <label>Note (optional)<textarea name="note" rows="2" maxlength="1000"></textarea></label>
    <button class="btn btn--primary" type="submit">Send feedback</button>
    <span role="status"></span>
  </form>
</details>`;
