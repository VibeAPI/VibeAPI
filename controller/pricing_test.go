package controller

import (
	"testing"

	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestPricingHidesPrivateGroupNames(t *testing.T) {
	pricing := []model.Pricing{
		{ModelName: "shared", EnableGroup: []string{"private", "public"}},
		{ModelName: "restricted", EnableGroup: []string{"private"}},
		{ModelName: "global", EnableGroup: []string{"all", "private"}},
	}
	public := filterPricingByUsableGroups(pricing, map[string]string{"public": "Public"})
	require.Len(t, public, 2)
	assert.Equal(t, "shared", public[0].ModelName)
	assert.Equal(t, []string{"public"}, public[0].EnableGroup)
	assert.Equal(t, "global", public[1].ModelName)
	assert.Equal(t, []string{"all"}, public[1].EnableGroup)
	// The same cached model list serves the next authenticated request.
	private := filterPricingByUsableGroups(pricing, map[string]string{"private": "Private", "public": "Public"})
	require.Len(t, private, 3)
	assert.Equal(t, []string{"private", "public"}, private[0].EnableGroup)
	assert.Equal(t, []string{"private"}, private[1].EnableGroup)
	assert.Equal(t, []string{"all", "private"}, private[2].EnableGroup)
}
