-- The barista and the cashier are the same person: one merged role.
UPDATE `staff_accounts` SET `role` = 'cashier' WHERE `role` = 'barista';
