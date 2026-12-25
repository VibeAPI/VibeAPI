package authz

const ResourceSupport = "support"
const ActionManageSupport = "manage"

var SupportManage = Permission{Resource: ResourceSupport, Action: ActionManageSupport}

func init() {
	RegisterResource(ResourceDefinition{
		Resource: ResourceSupport,
		LabelKey: "Customer support",
		Actions: []ActionDefinition{{
			Action:         ActionManageSupport,
			LabelKey:       "Manage support",
			DescriptionKey: "Reply to customer",
			DefaultRoles:   []string{BuiltInRoleAdmin},
		}},
	})
}
