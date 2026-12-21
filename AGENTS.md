---
description: Stickman 專案標準開發與發佈流程（需求確認 → 更新 Roadmap → 建立 Issue 與測試用例 → 本地開發測試 → 本地頁面確認 → 提交推送並關閉 Issue）
---

# Stickman 專案開發規範

針對本專案**所有後續功能新增、修改或修復需求**，必須嚴格遵循以下 6 個步驟，不可跳過或顛倒順序：

1. **確認需求**
   * 先完整理解並釐清需求細節。
   * 只要有任何不清楚、存在歧義或需要拍板的設計細節，**必須先向使用者提問確認**，確認完成前不得直接開始開發。
2. **更新路線圖**
   * 需求確認後，先將該需求同步更新至 `roadmap.md`。
3. **建立 GitHub Issue 與本地測試用例**
   * 在 GitHub 倉庫（`daniel-dev-cool/stickman`）建立對應的 Issue（例如透過 `gh issue create`）。
   * 同步在本地建立對應此需求的測試用例。
4. **本地開發與測試**
   * 依據需求在本地完成程式碼實作，並執行本地測試用例確認全部通過。
5. **彈出本地測試頁面供使用者確認**
   * 啟動本地測試伺服器，並開啟／彈出本地測試頁面讓使用者親自操作與驗收。
   * **未取得使用者明確確認前，禁止執行最終提交與推送。**
6. **提交、同步至 GitHub 並關閉 Issue**
   * 待使用者確認無誤後，將變更（含 `roadmap.md`、程式碼與測試）`git commit` 並 `git push` 同步至 GitHub。
   * 同時關閉對應的 GitHub Issue（於 commit message 加上 `Closes #<issue_number>` 並／或執行 `gh issue close <issue_number>` 確認關閉）。
