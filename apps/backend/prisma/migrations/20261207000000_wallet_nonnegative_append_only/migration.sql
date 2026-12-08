-- Balance cannot be negative. If legacy rows are negative, reconcile them before
-- applying this migration; do not silently rewrite financial history.
ALTER TABLE wallets
  ADD CONSTRAINT wallets_balance_nonnegative CHECK (balance >= 0);
