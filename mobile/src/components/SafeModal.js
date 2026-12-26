import React from 'react';
import { Modal, View, Platform, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '../i18n';
import { useToastMessage } from '../services/toastBus';

/**
 * React Native Modal'ın güvenli alan uyumlu hâli.
 *
 * Android 15+ (hedef API 35/36) uygulamaları kenardan kenara çizer: alttan açılan sayfaların
 * düğmeleri sistem gezinme çubuğunun altında kalır. Alttan açılan (animationType="slide")
 * sayfaların altına gezinme çubuğu yüksekliği kadar beyaz boşluk eklenir; ortada açılan
 * pencereler etkilenmez.
 *
 * Ana ekrandaki bildirim (ör. "Zorunlu alan eksik: …") pencere açıkken pencerenin arkasında kalacağı
 * için aynı mesaj pencerenin üstünde de gösterilir.
 */
export default function SafeModal({ children, animationType, visible, ...rest }) {
  const insets = useSafeAreaInsets();
  const toast = useToastMessage();
  const bottom = Platform.OS === 'android' && animationType === 'slide' ? insets.bottom : 0;
  return (
    <Modal animationType={animationType} visible={visible} statusBarTranslucent navigationBarTranslucent {...rest}>
      <View style={{ flex: 1 }}>
        {bottom > 0 ? (
          <View style={{ flex: 1 }}>
            <View style={{ flex: 1 }}>{children}</View>
            <View style={{ height: bottom, backgroundColor: '#fff' }} />
          </View>
        ) : children}
        {visible && toast ? (
          <View pointerEvents="none" style={[styles.toast, { top: insets.top + 12 }]}>
            <Text style={styles.toastText} numberOfLines={3}>{toast}</Text>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute', left: 16, right: 16, backgroundColor: '#0a1f11', borderRadius: 12,
    paddingVertical: 12, paddingHorizontal: 16, elevation: 12,
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 8, shadowOffset: { width: 0, height: 4 },
  },
  toastText: { color: '#ecfdf5', fontSize: 14, fontWeight: '700', textAlign: 'center' },
});
