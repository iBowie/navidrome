package soundscapes

import (
	"os"
	"path/filepath"
	"time"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

var _ = Describe("Real legacy sample packs", func() {
	It("imports the acceptance scenes from the supplied pack archives", func() {
		root := os.Getenv("SOUNDSCAPES_SAMPLE_ZIPS")
		if root == "" {
			Skip("set SOUNDSCAPES_SAMPLE_ZIPS to the directory containing skyrim.zip and minecraft.zip")
		}
		service := NewService(nil, NewStore(GinkgoT().TempDir()), fakeProber{})
		for _, archiveName := range []string{"minecraft.zip", "skyrim.zip"} {
			archive, err := os.Open(filepath.Join(root, archiveName))
			Expect(err).NotTo(HaveOccurred())
			staged, err := service.StageUpload(archive, archiveName, 4<<30)
			closeErr := archive.Close()
			Expect(err).NotTo(HaveOccurred())
			Expect(closeErr).To(Succeed())
			job := service.StartImport(staged, false)
			Eventually(func() string {
				current, err := service.Job(job.ID)
				Expect(err).NotTo(HaveOccurred())
				if current.State == "failed" {
					Fail(current.Message)
				}
				return current.State
			}, 5*time.Minute, time.Second).Should(Equal("waitingForReview"))
			job, err = service.CommitLegacyImport(GinkgoT().Context(), job.ID)
			Expect(err).NotTo(HaveOccurred())
			Expect(job.State).To(Equal("complete"))
		}
		scenes, err := service.Store.Scenes()
		Expect(err).NotTo(HaveOccurred())
		names := []string{}
		for _, scene := range scenes {
			names = append(names, scene.Name)
		}
		Expect(names).To(ContainElements(
			"Minecraft - Basalt Deltas",
			"Skyrim - Bannered Mare",
			"Skyrim - Morning Pine Forest (Rain)",
		))
	})
})
