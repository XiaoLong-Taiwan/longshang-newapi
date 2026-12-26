package controller

import (
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

func managedTokenOwner(c *gin.Context) *model.User {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid user ID")
		return nil
	}
	user, err := model.GetUserById(id, false)
	if err != nil {
		common.ApiError(c, err)
		return nil
	}
	if c.GetInt("role") < common.RoleAdminUser || !canManageTargetRole(c.GetInt("role"), user.Role) {
		common.ApiErrorStatus(c, http.StatusForbidden, common.NewMessage("No permission to access users of same or higher level"))
		return nil
	}
	return user
}

func AdminListUserTokens(c *gin.Context) {
	user := managedTokenOwner(c)
	if user == nil {
		return
	}
	page := common.GetPageQuery(c)
	tokens, err := model.GetAllUserTokens(user.Id, page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	total, err := model.CountUserTokens(user.Id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	page.SetTotal(int(total))
	page.SetItems(buildMaskedTokenResponses(tokens))
	common.ApiSuccess(c, page)
}

func AdminManageUserToken(c *gin.Context) {
	user := managedTokenOwner(c)
	if user == nil {
		return
	}
	tokenID, err := strconv.Atoi(c.Param("token_id"))
	if err != nil || tokenID <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	token, err := model.GetTokenByIds(tokenID, user.Id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	var request struct {
		Action string `json:"action"`
	}
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	operation := service.AdminUserTokenContext{UserID: user.Id, TokenID: token.Id, Action: request.Action}
	if !operation.Valid() {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	authorization := requireAdminUserProof(c, service.VerificationScopeAdminUserTokenManage, operation)
	if authorization == nil {
		return
	}
	if request.Action == "delete" {
		err = token.Delete()
	} else {
		token.Status = common.TokenStatusDisabled
		if request.Action == "enable" {
			if token.ExpiredTime != -1 && token.ExpiredTime <= common.GetTimestamp() {
				common.ApiErrorT(c, "Token has expired and cannot be enabled. Please modify the expiration time or set it to never expire")
				return
			}
			if !token.UnlimitedQuota && token.RemainQuota <= 0 {
				common.ApiErrorT(c, "Token quota is exhausted and cannot be enabled. Please modify the remaining quota or set it to unlimited")
				return
			}
			token.Status = common.TokenStatusEnabled
		}
		err = token.UpdateStatus()
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAuditFor(c, user.Id, "user.token.manage", map[string]any{
		"action": request.Action, "token_id": token.Id, "name": token.Name,
		"username": user.Username, "verification_method": authorization.Method,
	})
	common.ApiSuccess(c, buildMaskedTokenResponse(token))
}
