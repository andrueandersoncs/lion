-- Lets plugin managers install this repository directly, e.g. lazy.nvim's
-- `{ "leostera/spock", lazy = false }`. The Neovim plugin lives in editors/spock.nvim.
local root = vim.fn.fnamemodify(debug.getinfo(1, 'S').source:sub(2), ':p:h:h')
local plugin = root .. '/editors/spock.nvim'
if not vim.tbl_contains(vim.opt.runtimepath:get(), plugin) then
  vim.opt.runtimepath:append(plugin)
end
dofile(plugin .. '/plugin/spock.lua')
